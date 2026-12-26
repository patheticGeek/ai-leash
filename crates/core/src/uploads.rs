//! Files that clients send to go with a message
//! (`ai_leash_protocol::uploads`). Once a file is whole it's an attachment like
//! any other (`attachments.rs`).

use crate::app_context::AppContext;
use crate::attachments::{self, Attachment};
use crate::db;
use crate::host::{blocking, Answer, Caller, Handle};
use crate::thread::transcript;
use ai_leash_protocol::envelope::HostError;
use ai_leash_protocol::host::Empty;
use ai_leash_protocol::registry::*;
use ai_leash_protocol::uploads::*;
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use std::collections::HashMap;
use std::fs::{self, OpenOptions};
use std::io::{Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use uuid::Uuid;

/// By their id.
#[derive(Default)]
pub struct Uploads(Mutex<HashMap<String, Arc<Mutex<Upload>>>>);

struct Upload {
    /// Among the attachments, whose sweep takes one that's never finished.
    dir: PathBuf,
    name: String,
    size: u64,
    received: u64,
    /// What it has become. An answer can get lost.
    attachment: Option<Attachment>,
}

impl Upload {
    fn file(&self) -> PathBuf {
        self.dir.join("upload")
    }

    fn add(&mut self, offset: u64, data: &[u8]) -> Answer<()> {
        let invalid = |message: &str| Err(HostError::invalid_params(message));
        let end = offset + data.len() as u64;
        if end <= self.received {
            // It's there already.
            return Ok(());
        }
        if offset != self.received {
            return invalid("That isn't the piece that comes next.");
        }
        if end > self.size {
            return invalid("That's more than the file has.");
        }
        if offset == 0 {
            attachments::check_upload(&self.name, self.size, data)?;
        }
        self.write(offset, data)
            .map_err(|e| format!("Couldn't save {}: {e}", self.name))?;
        self.received = end;
        Ok(())
    }

    fn write(&self, offset: u64, data: &[u8]) -> std::io::Result<()> {
        let mut file = OpenOptions::new().write(true).open(self.file())?;
        file.seek(SeekFrom::Start(offset))?;
        file.write_all(data)
    }

    fn finish(&mut self, root: &Path) -> Answer<Attachment> {
        if let Some(attachment) = &self.attachment {
            return Ok(attachment.clone());
        }
        if self.received != self.size {
            let missing = "Not all of that file has arrived.";
            return Err(HostError::invalid_params(missing));
        }
        let attachment = attachments::stage_upload(root, &self.file(), &self.name)?;
        let _ = fs::remove_dir_all(&self.dir);
        self.attachment = Some(attachment.clone());
        Ok(attachment)
    }
}

impl Uploads {
    fn find(&self, id: &str) -> Answer<Arc<Mutex<Upload>>> {
        let upload = self.0.lock().unwrap().get(id).cloned();
        upload.ok_or_else(|| HostError::not_found("Attach that file again."))
    }
}

fn start(ctx: &AppContext, p: StartUploadParams) -> Answer<StartedUpload> {
    let upload_id = Uuid::new_v4().to_string();
    let upload = Upload {
        dir: attachments::root(&ctx.paths).join(&upload_id),
        name: p.name,
        size: p.size,
        received: 0,
        attachment: None,
    };
    let made = fs::create_dir_all(&upload.dir).and_then(|()| fs::File::create(upload.file()));
    made.map_err(|e| format!("Couldn't save {}: {e}", upload.name))?;
    let mut uploads = ctx.state.uploads.0.lock().unwrap();
    uploads.insert(upload_id.clone(), Arc::new(Mutex::new(upload)));
    Ok(StartedUpload { upload_id })
}

fn add(ctx: &AppContext, p: UploadPieceParams) -> Answer<Empty> {
    let upload = ctx.state.uploads.find(&p.upload_id)?;
    let data = STANDARD.decode(p.data);
    let data = data.map_err(|e| HostError::invalid_params(e.to_string()))?;
    upload.lock().unwrap().add(p.offset, &data)?;
    Ok(Empty {})
}

fn finish(ctx: &AppContext, p: UploadParams) -> Answer<UploadedFile> {
    let upload = ctx.state.uploads.find(&p.upload_id)?;
    let finished = upload
        .lock()
        .unwrap()
        .finish(&attachments::root(&ctx.paths));
    Ok(UploadedFile {
        attachment: transcript::attachment(finished?),
    })
}

fn discard(ctx: &AppContext, p: DiscardUploadParams) -> Answer<Empty> {
    let upload = ctx.state.uploads.0.lock().unwrap().remove(&p.id);
    let id = match upload {
        None => p.id,
        Some(upload) => {
            let upload = upload.lock().unwrap();
            let Some(attachment) = &upload.attachment else {
                let _ = fs::remove_dir_all(&upload.dir);
                return Ok(Empty {});
            };
            attachment.id.clone()
        }
    };
    // One that went with a message after all stays with it.
    if !db::referenced_attachment_ids(ctx.db()).contains(&id) {
        attachments::discard(&attachments::root(&ctx.paths), &id);
    }
    Ok(Empty {})
}

macro_rules! handle {
    ($($method:ident($params:ty) -> $result:ty = $work:ident;)*) => {$(
        impl Handle for $method {
            async fn handle(ctx: &AppContext, _: &Caller, p: $params) -> Answer<$result> {
                let ctx = ctx.clone();
                blocking(move || $work(&ctx, p)).await
            }
        }
    )*};
}

handle! {
    UploadsStart(StartUploadParams) -> StartedUpload = start;
    UploadsPiece(UploadPieceParams) -> Empty = add;
    UploadsFinish(UploadParams) -> UploadedFile = finish;
    UploadsDiscard(DiscardUploadParams) -> Empty = discard;
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_context::tests::{test_context, TestContext};
    use ai_leash_protocol::envelope::ErrorCode;

    fn begin(t: &TestContext, name: &str, size: usize) -> String {
        let name = name.to_string();
        let size = size as u64;
        let started = start(&t.ctx, StartUploadParams { name, size });
        started.unwrap().upload_id
    }

    fn piece(t: &TestContext, id: &str, offset: u64, data: &[u8]) -> Answer<Empty> {
        let piece = UploadPieceParams {
            upload_id: id.into(),
            offset,
            data: STANDARD.encode(data),
        };
        add(&t.ctx, piece)
    }

    fn end(t: &TestContext, id: &str) -> Answer<Attachment> {
        let upload_id = id.to_string();
        let id = finish(&t.ctx, UploadParams { upload_id })?.attachment.id;
        Ok(attachments::load(&attachments::root(&t.ctx.paths), &id).unwrap())
    }

    fn drop_it(t: &TestContext, id: &str) {
        discard(&t.ctx, DiscardUploadParams { id: id.into() }).unwrap();
    }

    #[test]
    fn a_file_comes_in_pieces() {
        let t = test_context();
        let id = begin(&t, "notes.txt", 11);
        piece(&t, &id, 0, b"hello ").unwrap();
        // Asked for twice, as the answer got lost.
        piece(&t, &id, 0, b"hello ").unwrap();
        let code = |answer: Answer<Empty>| answer.unwrap_err().code;
        let gap = piece(&t, &id, 8, b"rld");
        assert_eq!(code(gap), ErrorCode::InvalidParams);
        assert_eq!(end(&t, &id).unwrap_err().code, ErrorCode::InvalidParams);
        let too_long = piece(&t, &id, 6, b"world and more");
        assert_eq!(code(too_long), ErrorCode::InvalidParams);
        piece(&t, &id, 6, b"world").unwrap();

        let file = end(&t, &id).unwrap();
        assert_eq!((file.name.as_str(), file.size), ("notes.txt", 11));
        assert_eq!(file.original_path, None);
        let stored = file.stored_path.clone().unwrap();
        assert_eq!(fs::read_to_string(&stored).unwrap(), "hello world");
        // It's still that one file.
        assert_eq!(end(&t, &id).unwrap(), file);
        drop_it(&t, &id);
        assert!(!Path::new(&stored).exists());
        assert_eq!(end(&t, &id).unwrap_err().code, ErrorCode::NotFound);
    }

    #[test]
    fn whats_called_off_or_too_large_leaves_nothing() {
        let t = test_context();
        let id = begin(&t, "notes.txt", 11);
        piece(&t, &id, 0, b"hello ").unwrap();
        drop_it(&t, &id);
        let huge = begin(&t, "disk.img", 60 * 1024 * 1024);
        assert!(piece(&t, &huge, 0, &[0; 100]).is_err());
        drop_it(&t, &huge);
        let left = fs::read_dir(attachments::root(&t.ctx.paths)).unwrap();
        assert_eq!(left.count(), 0);
    }
}
