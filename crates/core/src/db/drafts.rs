//! `drafts` table access: what's written in a message box and isn't sent yet,
//! one per thread and one per project for the thread that isn't there yet.
//! Every client shows the same one, and the last one written wins. One that was
//! emptied stays as an empty row, so an older one that comes in late doesn't
//! bring it back. `crate::drafts` serves them.

use super::Db;
use crate::attachments::Attachment;
use ai_leash_protocol::composer::NewWorktree;
use ai_leash_protocol::drafts::DraftOf;
use rusqlite::{params, Connection, OptionalExtension};

pub(super) const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS drafts (
        thread_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        text TEXT NOT NULL,
        attachments TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (thread_id, project_id)
    );
";

#[derive(Clone, Debug, PartialEq)]
pub struct SavedDraft {
    pub text: String,
    pub attachments: Vec<Attachment>,
    pub new_worktree: Option<NewWorktree>,
    pub updated_at_ms: i64,
}

/// The columns that say whose it is. No id is empty.
fn key(of: &DraftOf) -> (&str, &str) {
    let DraftOf {
        thread_id,
        project_id,
    } = of;
    match thread_id {
        Some(id) => (id, ""),
        None => ("", project_id.as_deref().unwrap_or_default()),
    }
}

pub fn get_draft(db: &Db, of: &DraftOf) -> Option<SavedDraft> {
    let conn = db.reader();
    let (thread, project) = key(of);
    conn.query_row(
        "SELECT text, attachments, updated_at, new_worktree FROM drafts
         WHERE thread_id = ?1 AND project_id = ?2",
        params![thread, project],
        |row| {
            Ok(SavedDraft {
                text: row.get(0)?,
                attachments: serde_json::from_str(&row.get::<_, String>(1)?).unwrap_or_default(),
                updated_at_ms: row.get(2)?,
                new_worktree: row
                    .get::<_, Option<String>>(3)?
                    .and_then(|json| serde_json::from_str(&json).ok()),
            })
        },
    )
    .optional()
    .unwrap_or_default()
}

/// Whether it was: not when there is one as late, or later.
pub fn save_draft(db: &Db, of: &DraftOf, draft: &SavedDraft) -> Result<bool, String> {
    let attachments = serde_json::to_string(&draft.attachments).map_err(|e| e.to_string())?;
    let new_worktree = draft
        .new_worktree
        .as_ref()
        .map(serde_json::to_string)
        .transpose()
        .map_err(|e| e.to_string())?;
    let (thread, project) = key(of);
    let conn = db.0.lock().unwrap();
    conn.execute(
        "INSERT INTO drafts
             (thread_id, project_id, text, attachments, updated_at, new_worktree)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT (thread_id, project_id) DO UPDATE SET
             text = excluded.text,
             attachments = excluded.attachments,
             updated_at = excluded.updated_at,
             new_worktree = excluded.new_worktree
         WHERE excluded.updated_at > drafts.updated_at",
        params![
            thread,
            project,
            draft.text,
            attachments,
            draft.updated_at_ms,
            new_worktree
        ],
    )
    .map(|saved| saved > 0)
    .map_err(|e| e.to_string())
}

pub(super) fn delete_thread_draft(conn: &Connection, thread_id: &str) {
    let _ = conn.execute("DELETE FROM drafts WHERE thread_id = ?1", [thread_id]);
}

pub(super) fn delete_project_draft(conn: &Connection, project_id: &str) {
    let _ = conn.execute("DELETE FROM drafts WHERE project_id = ?1", [project_id]);
}

/// Every attachment a draft has, for `messages::referenced_attachment_ids`.
pub(super) fn draft_attachment_ids(conn: &Connection) -> Vec<String> {
    let saved = conn
        .prepare("SELECT attachments FROM drafts")
        .and_then(|mut stmt| {
            stmt.query_map([], |row| row.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()
        });
    let saved = saved.unwrap_or_default();
    saved
        .iter()
        .filter_map(|json| serde_json::from_str::<Vec<Attachment>>(json).ok())
        .flatten()
        .map(|a| a.id)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{
        delete_thread, ensure_project, referenced_attachment_ids, save_message, unlist_project,
    };
    use crate::thread::tests::test_state;

    fn draft(text: &str, updated_at_ms: i64) -> SavedDraft {
        SavedDraft {
            text: text.into(),
            attachments: vec![],
            new_worktree: None,
            updated_at_ms,
        }
    }

    fn of(thread_id: Option<&str>, project_id: Option<&str>) -> DraftOf {
        DraftOf {
            thread_id: thread_id.map(String::from),
            project_id: project_id.map(String::from),
        }
    }

    #[test]
    fn the_last_one_written_wins() {
        let db = &test_state().db;
        let of = of(Some("t1"), None);
        assert_eq!(get_draft(db, &of), None);
        assert_eq!(save_draft(db, &of, &draft("Fix", 5)), Ok(true));
        assert_eq!(save_draft(db, &of, &draft("Late", 4)), Ok(false));
        assert_eq!(save_draft(db, &of, &draft("As late", 5)), Ok(false));
        assert_eq!(get_draft(db, &of), Some(draft("Fix", 5)));

        // Sent. What another device wrote before that doesn't bring it back.
        assert_eq!(save_draft(db, &of, &draft("", 7)), Ok(true));
        assert_eq!(save_draft(db, &of, &draft("Fix i", 6)), Ok(false));
        assert_eq!(get_draft(db, &of), Some(draft("", 7)));
    }

    #[test]
    fn a_thread_and_each_project_have_their_own_and_take_it_along() {
        let db = &test_state().db;
        let message = crate::thread::ChatMessage {
            role: "user".into(),
            content: "Hi".into(),
            tool_calls: None,
            attachments: vec![],
        };
        save_message(db, "t1", "/code/studio", &message);
        let project = ensure_project(db, "/code/studio");
        let all = [
            of(Some("t1"), None),
            of(None, Some(&project)),
            of(None, None),
        ];
        let file = Attachment {
            id: "a1".into(),
            kind: crate::attachments::AttachmentKind::Text,
            name: "notes.md".into(),
            mime: "text/markdown".into(),
            size: 3,
            original_path: None,
            stored_path: None,
            stored_size: 0,
            width: None,
            height: None,
            downscaled: false,
            truncated: false,
        };
        for (n, of) in (1..).zip(&all) {
            let mut one = draft(&format!("Draft {n}"), n);
            one.attachments = vec![Attachment {
                id: format!("a{n}"),
                ..file.clone()
            }];
            save_draft(db, of, &one).unwrap();
        }
        let texts = || {
            let texts = all.iter().map(|of| get_draft(db, of).map(|d| d.text));
            texts.collect::<Vec<_>>()
        };
        let some = |text: &str| Some(text.to_string());
        assert_eq!(texts(), [some("Draft 1"), some("Draft 2"), some("Draft 3")]);
        assert_eq!(referenced_attachment_ids(db).len(), 3);

        delete_thread(db, "t1");
        assert_eq!(texts(), [None, some("Draft 2"), some("Draft 3")]);
        unlist_project(db, &project);
        assert_eq!(texts(), [None, None, some("Draft 3")]);
        assert_eq!(referenced_attachment_ids(db).len(), 1);
    }
}
