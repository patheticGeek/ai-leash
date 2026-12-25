//! A checkout's files on a phone, to look at (`ai_leash_protocol::files`): the
//! `files.…` methods. They're the Files tab's (`crate::commands`), in pages,
//! and as confined to the checkout as its are (`resolve_within_root`).
//!
//! A phone on Read opens none that git ignores (`check_open`): that's where keys
//! and local settings are. It still sees their names.
//!
//! A file is read as it's sent, a page or a piece at a time: it can be larger
//! than what fits in memory.

use super::compose::{failed, Outcome};
use super::review::{checkout_of, cut, page, phone_change, size, Checkout};
use super::rpc::{error, read, write, Access, Answer};
use super::transcript::MAX_BYTES;
use crate::app_context::AppContext;
use crate::commands::{self, can_view_file, resolve_within_root};
use crate::git::is_ignored;
use crate::git_diff::{rel_of, MAX_FILE_LINES};
use crate::git_status::git_status;
use crate::state::blocking;
use ai_leash_protocol::files::{
    ChangedFile, FilesBytesParams, FilesBytesResult, FilesChangesParams, FilesChangesResult,
    FilesListParams, FilesListResult, FilesSearchParams, FilesSearchResult, FilesTextParams,
    FilesTextResult, FolderEntry, FoundFile,
};
use ai_leash_protocol::rpc::{method, ErrorCode, RpcError};
use base64::Engine;
use futures_util::future::BoxFuture;
use serde_json::Value;
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

/// What a method needs, and its work. None: there's no such method.
pub fn route(
    ctx: &AppContext,
    access: Access,
    name: &str,
    params: Value,
) -> Option<(Access, BoxFuture<'static, Answer>)> {
    let ctx = ctx.clone();
    let work: BoxFuture<'static, Answer> = match name {
        method::FILES_LIST => Box::pin(list(ctx, params)),
        method::FILES_SEARCH => Box::pin(search(ctx, params)),
        method::FILES_CHANGES => Box::pin(changes(ctx, params)),
        method::FILES_TEXT => Box::pin(text(ctx, access, params)),
        method::FILES_BYTES => Box::pin(bytes(ctx, access, params)),
        _ => return None,
    };
    Some((Access::Read, work))
}

// ---- Where ------------------------------------------------------------------

/// Something in the checkout.
struct Place {
    path: PathBuf,
    /// From the checkout on.
    rel: String,
}

/// The checkout's folder. A thread without a project has none: it works in the
/// user's home, which isn't for phones to look around in.
pub(super) async fn root_of(
    ctx: &AppContext,
    thread_id: Option<String>,
    project_id: Option<String>,
) -> Outcome<PathBuf> {
    let state = ctx.state.clone();
    let id = thread_id.clone();
    let has_project = blocking(move || {
        let root = id
            .map(|id| commands::get_thread_root(&state, &id))
            .transpose()?;
        Ok(root.is_none_or(|root| !root.project_root.as_os_str().is_empty()))
    });
    let has_project = has_project.await.map_err(failed)?;
    let Checkout { root, .. } = checkout_of(ctx, thread_id, project_id).await?;
    if !has_project {
        let none = "That thread isn't in a project.";
        return Err(error(ErrorCode::InvalidParams, none));
    }
    Ok(root)
}

/// `path` in the checkout, whole or from there on. Whether there's something
/// outside isn't told.
fn place_of(root: &Path, path: &str) -> Outcome<Place> {
    let asked = Path::new(path);
    let is_plain = |path: &Path| path.components().all(|c| matches!(c, Component::Normal(_)));
    let from_root = match asked.is_absolute() {
        true => asked.strip_prefix(root).ok(),
        false => Some(asked),
    };
    let from_root = from_root.filter(|path| is_plain(path));
    let gone = || error(ErrorCode::NotFound, "That isn't in the checkout any more.");
    let outside = || error(ErrorCode::InvalidParams, "That isn't in this checkout.");
    let there = resolve_within_root(root, path).map_err(|why| {
        // All it says of one inside is that its folder isn't there.
        let is_inside = from_root.is_some() && why != commands::OUTSIDE_ROOT_ERROR;
        if is_inside {
            gone()
        } else {
            outside()
        }
    })?;
    if !there.exists() {
        return Err(gone());
    }
    let rel = match from_root {
        Some(path) => path.to_string_lossy().replace('\\', "/"),
        None => rel_of(
            &root.canonicalize().map_err(|_| gone())?,
            &there.to_string_lossy(),
        ),
    };
    Ok(Place { path: there, rel })
}

/// The same, for a file: a folder has nothing to read, and what's neither may
/// never answer.
fn file_of(root: &Path, path: &str) -> Outcome<Place> {
    let place = place_of(root, path)?;
    if !place.path.is_file() {
        return Err(error(ErrorCode::InvalidParams, "That isn't a file."));
    }
    Ok(place)
}

/// Whether a phone with `access` may see what's in the file at `rel`, there or
/// not: on Read not when git ignores it, nor git's own.
pub(super) fn check_open(access: Access, root: &Path, rel: &str) -> Outcome<()> {
    if access >= Access::ReadWrite {
        return Ok(());
    }
    let root = root.canonicalize().map_err(unreadable)?;
    let path = root.join(rel);
    let name = path.file_name().unwrap_or_default();
    let named = path.parent().map_or(root.clone(), real).join(name);
    // A link is as closed as what it leads to.
    for path in [real(&path), named] {
        let is_git = |part: Component| part.as_os_str().eq_ignore_ascii_case(".git");
        let is_closed = match path.strip_prefix(&root) {
            Ok(inside) if !inside.components().any(is_git) => {
                is_ignored(&root, &path).map_err(failed)?
            }
            _ => true,
        };
        if is_closed {
            let why = "Git ignores this file, so a phone that can only read can't open it. \
                       Give this phone Read & write on the computer, in Settings > Connectivity.";
            return Err(error(ErrorCode::NotAllowed, why));
        }
    }
    Ok(())
}

/// `path` with the links in it followed, as far as it's there.
fn real(path: &Path) -> PathBuf {
    path.canonicalize()
        .unwrap_or_else(|_| match (path.parent(), path.file_name()) {
            (Some(folder), Some(name)) => real(folder).join(name),
            _ => path.into(),
        })
}

/// `work`, off the async runtime.
async fn off_runtime<T: Send + 'static>(
    work: impl FnOnce() -> Outcome<T> + Send + 'static,
) -> Outcome<T> {
    blocking(move || Ok(work())).await.map_err(failed)?
}

fn unreadable(e: std::io::Error) -> RpcError {
    failed(format!("Couldn't read it: {e}"))
}

// ---- The tree ---------------------------------------------------------------

async fn list(ctx: AppContext, params: Value) -> Answer {
    let FilesListParams {
        thread_id,
        project_id,
        path,
        after,
    } = read(params)?;
    let root = root_of(&ctx, thread_id, project_id).await?;
    let checkout = root.to_string_lossy().into_owned();
    let folder = off_runtime(move || {
        let place = path.map(|path| place_of(&root, &path)).transpose()?;
        if place.as_ref().is_some_and(|place| !place.path.is_dir()) {
            return Err(error(ErrorCode::InvalidParams, "That isn't a folder."));
        }
        Ok(place.map(|place| place.path.to_string_lossy().into_owned()))
    });
    let listed = commands::list_dir(checkout, folder.await?).await;
    let entries = listed.map_err(failed)?.into_iter();
    let had = after.unwrap_or(0);
    let left = entries.skip(had).map(|entry| FolderEntry {
        name: entry.name,
        is_dir: entry.is_dir,
        is_binary: !entry.can_open,
    });
    let (entries, has_more) = page(left);
    write(FilesListResult {
        after: has_more.then_some(had + entries.len()),
        entries,
    })
}

async fn search(ctx: AppContext, params: Value) -> Answer {
    let FilesSearchParams {
        thread_id,
        project_id,
        query,
    } = read(params)?;
    let root = root_of(&ctx, thread_id, project_id).await?;
    let found = commands::search_files(root.to_string_lossy().into_owned(), query);
    let found = found.await.map_err(failed)?.into_iter();
    let (files, _) = page(found.map(|file| FoundFile {
        path: rel_of(&root, &file.path),
        is_binary: !file.can_open,
    }));
    write(FilesSearchResult { files })
}

async fn changes(ctx: AppContext, params: Value) -> Answer {
    let FilesChangesParams {
        thread_id,
        project_id,
        after,
    } = read(params)?;
    let root = root_of(&ctx, thread_id, project_id).await?;
    let status = git_status(root.to_string_lossy().into_owned()).await;
    let Some(status) = status.map_err(failed)? else {
        return write(FilesChangesResult {
            is_not_a_repository: true,
            ..Default::default()
        });
    };
    let changed = status.files.into_iter().map(|file| ChangedFile {
        path: rel_of(&root, &file.path),
        is_dir: file.is_dir,
        change: Some(phone_change(file.change)),
        is_staged: file.is_staged,
    });
    let ignored = status.ignored.into_iter().map(|ignored| ChangedFile {
        path: rel_of(&root, &ignored.path),
        is_dir: ignored.is_dir,
        change: None,
        is_staged: false,
    });
    let mut files: Vec<ChangedFile> = changed.chain(ignored).collect();
    files.sort_by(|a, b| a.path.cmp(&b.path));
    let left = files
        .into_iter()
        .filter(|f| after.as_ref().is_none_or(|after| f.path > *after));
    let (files, has_more) = page(left);
    write(FilesChangesResult {
        after: files.last().filter(|_| has_more).map(|f| f.path.clone()),
        files,
        is_not_a_repository: false,
    })
}

// ---- A file -----------------------------------------------------------------

async fn text(ctx: AppContext, access: Access, params: Value) -> Answer {
    let FilesTextParams {
        thread_id,
        project_id,
        path,
        page,
        line,
    } = read(params)?;
    let root = root_of(&ctx, thread_id, project_id).await?;
    let found = off_runtime(move || {
        let Place { path, rel } = file_of(&root, &path)?;
        check_open(access, &root, &rel)?;
        let found = if can_view_file(&path) {
            let file = BufReader::new(File::open(&path).map_err(unreadable)?);
            lines_at(file, page, line).map_err(unreadable)?
        } else {
            FilesTextResult {
                is_binary: true,
                ..Default::default()
            }
        };
        Ok(FilesTextResult { path: rel, ..found })
    });
    write(found.await?)
}

/// The page asked for, or else the one with `line` on it. A page has as many
/// lines as a file's diff at most, and fits in a message. Where each begins only
/// depends on the file.
fn lines_at(
    mut file: impl BufRead,
    page: Option<usize>,
    line: Option<usize>,
) -> std::io::Result<FilesTextResult> {
    let mut found = FilesTextResult {
        first_line: 1,
        ..Default::default()
    };
    // Of the page that's being read, whether it's `found` or one after it.
    let (mut at, mut lines, mut bytes) = (0, 0, 0);
    let mut is_found = false;
    let mut raw = Vec::new();
    while file.read_until(b'\n', &mut raw)? > 0 {
        let text = String::from_utf8_lossy(&raw);
        let text = text.trim_end_matches(['\n', '\r']);
        let mut size = size(&text);
        if lines > 0 && (lines == MAX_FILE_LINES || bytes + size > MAX_BYTES) {
            is_found |= match (page, line) {
                (Some(page), _) => at == page,
                (None, Some(line)) => line <= found.line_count,
                (None, None) => true,
            };
            (at, lines, bytes) = (at + 1, 0, 0);
            if !is_found {
                found.page = at;
                found.first_line = found.line_count + 1;
                found.is_cut = false;
                found.text.clear();
            }
        }
        if !is_found {
            if lines > 0 {
                found.text.push('\n');
            }
            let mut text = text.to_string();
            if size > MAX_BYTES {
                // JSON writes a byte as six at most.
                cut(&mut text, MAX_BYTES / 6);
                found.is_cut = true;
            }
            found.text.push_str(&text);
        }
        size = size.min(MAX_BYTES);
        lines += 1;
        bytes += size;
        found.line_count += 1;
        raw.clear();
    }
    found.page_count = at + 1;
    Ok(found)
}

/// As many as go in a message in base64, which writes three as four.
const PIECE_BYTES: u64 = (MAX_BYTES / 4 * 3) as u64;

async fn bytes(ctx: AppContext, access: Access, params: Value) -> Answer {
    let FilesBytesParams {
        thread_id,
        project_id,
        path,
        offset,
    } = read(params)?;
    let root = root_of(&ctx, thread_id, project_id).await?;
    let piece = off_runtime(move || {
        let Place { path, rel } = file_of(&root, &path)?;
        check_open(access, &root, &rel)?;
        let mut file = File::open(path).map_err(unreadable)?;
        let about = file.metadata().map_err(unreadable)?;
        let changed_at = about.modified().ok();
        let changed_at = changed_at.and_then(|at| at.duration_since(UNIX_EPOCH).ok());
        file.seek(SeekFrom::Start(offset)).map_err(unreadable)?;
        let mut piece = Vec::new();
        let mut rest = file.take(PIECE_BYTES);
        rest.read_to_end(&mut piece).map_err(unreadable)?;
        Ok(FilesBytesResult {
            data: base64::engine::general_purpose::STANDARD.encode(piece),
            size: about.len(),
            version: format!(
                "{:x}-{:x}",
                changed_at.map_or(0, |at| at.as_nanos()),
                about.len()
            ),
        })
    });
    write(piece.await?)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(text: &str, page: Option<usize>, line: Option<usize>) -> FilesTextResult {
        lines_at(text.as_bytes(), page, line).unwrap()
    }

    #[test]
    fn a_short_file_is_one_page() {
        let all = read("one\r\ntwo\n\n", None, None);
        assert_eq!(all.text, "one\ntwo\n");
        assert_eq!((all.page, all.page_count), (0, 1));
        assert_eq!((all.first_line, all.line_count), (1, 3));
        let empty = read("", None, Some(4));
        assert_eq!(
            (&*empty.text, empty.line_count, empty.page_count),
            ("", 0, 1)
        );
    }

    #[test]
    fn a_long_file_is_paged_by_lines() {
        let count = MAX_FILE_LINES * 2 + 1;
        let long: String = (1..=count).map(|n| format!("{n}\n")).collect();
        let page = |page, line| {
            let page = read(&long, page, line);
            assert_eq!((page.page_count, page.line_count), (3, count));
            let first = page.first_line.to_string();
            assert_eq!(page.text.lines().next(), Some(&*first));
            (page.page, page.text.lines().count())
        };
        assert_eq!(page(None, None), (0, MAX_FILE_LINES));
        assert_eq!(page(Some(1), None), (1, MAX_FILE_LINES));
        assert_eq!(page(None, Some(MAX_FILE_LINES)), (0, MAX_FILE_LINES));
        assert_eq!(page(None, Some(MAX_FILE_LINES + 1)), (1, MAX_FILE_LINES));
        assert_eq!(page(None, Some(count)), (2, 1));
        // It has become shorter.
        assert_eq!(page(Some(9), None), (2, 1));
        assert_eq!(page(None, Some(count * 2)), (2, 1));
    }

    #[test]
    fn a_page_fits_in_a_message() {
        // Each is written as two.
        let quotes = "\"".repeat(MAX_BYTES / 8);
        let wide = format!("{quotes}\n").repeat(5);
        let first = read(&wide, None, None);
        assert_eq!((first.page_count, first.text.lines().count()), (2, 3));
        assert!(size(&first) < MAX_BYTES + 1000 && !first.is_cut);

        let one = format!("a\n{}\nb\n", "\u{1}".repeat(MAX_BYTES));
        let cut = read(&one, Some(1), None);
        assert!(cut.is_cut && size(&cut) < MAX_BYTES + 1000);
        assert_eq!((cut.first_line, cut.page_count), (2, 3));
        assert!(!read(&one, Some(2), None).is_cut);
    }

    #[test]
    fn nothing_leads_out_of_the_checkout() {
        let outside = tempfile::tempdir().unwrap();
        std::fs::write(outside.path().join("key"), "").unwrap();
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        std::fs::create_dir(root.join("src")).unwrap();
        std::fs::write(root.join("src/a.ts"), "").unwrap();
        let rel = |path: &str| place_of(root, path).map(|place| place.rel);
        let whole = |path: &str| root.join(path).display().to_string();
        assert_eq!(rel("src/a.ts").unwrap(), "src/a.ts");
        assert_eq!(rel(&whole("src/a.ts")).unwrap(), "src/a.ts");
        assert_eq!(rel("src/../src/a.ts").unwrap(), "src/a.ts");
        for gone in ["src/b.ts", "lib/b.ts", &whole("lib/b.ts")] {
            assert_eq!(rel(gone).unwrap_err().code, ErrorCode::NotFound, "{gone}");
        }
        let key = outside.path().join("key").display().to_string();
        #[cfg(unix)]
        std::os::unix::fs::symlink(outside.path(), root.join("link")).unwrap();
        let mut outside = vec![&*key, "/no/such/file", "../key", "../no/such"];
        if cfg!(unix) {
            outside.push("link/key");
        }
        for path in outside {
            let code = rel(path).unwrap_err().code;
            assert_eq!(code, ErrorCode::InvalidParams, "{path}");
        }
        let folder = file_of(root, "src").err().unwrap();
        assert_eq!(folder.code, ErrorCode::InvalidParams);
    }
}
