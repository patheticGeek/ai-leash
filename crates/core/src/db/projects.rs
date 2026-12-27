//! Project identity and metadata.
//!
//! Project rows are deliberately lightweight for now. Files such as
//! `AGENTS.md`, memory, skills, and actions remain under the project root;
//! this table gives persisted threads a stable owner that is separate
//! from the current filesystem path.

use super::{now, Db};
use rusqlite::{params, Connection};
use std::path::Path;
use uuid::Uuid;

#[derive(Clone, Debug, PartialEq)]
pub struct ProjectSummary {
    pub id: String,
    pub root_path: String,
    pub name: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub last_opened_at: Option<i64>,
    /// The project's icon, relative to its root (`project_icon.rs`), or
    /// `None` when it has none or hasn't been looked for yet.
    pub icon_path: Option<String>,
    /// Its place among the projects the user added; `None` for one they
    /// removed, or never added.
    pub list_position: Option<i64>,
    /// Its threads, its board's own included. Not the hidden ones (sub-agents,
    /// side threads), which belong to one of these.
    pub thread_count: usize,
}

fn project_name(root_path: &str) -> String {
    Path::new(root_path)
        .file_name()
        .and_then(|name| name.to_str())
        .filter(|name| !name.is_empty())
        .unwrap_or(root_path)
        .to_string()
}

/// Names the projects `Db::open` made for threads that had none after their
/// folder, as any other. Older builds left them named by their whole path.
pub(super) fn name_after_folder(conn: &Connection) -> rusqlite::Result<()> {
    let mut stmt = conn.prepare(
        "SELECT id, root_path FROM projects WHERE name IN (root_path, rtrim(root_path, '/'))",
    )?;
    let named_by_path: Vec<(String, String)> = stmt
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<Result<_, _>>()?;
    for (id, root) in named_by_path {
        conn.execute(
            "UPDATE projects SET name = ?1 WHERE id = ?2",
            params![project_name(&root), id],
        )?;
    }
    Ok(())
}

/// Returns the stable project id for `root_path`, creating the project row
/// when this is the first time the folder has been opened.
pub(super) fn ensure_project_connection(conn: &Connection, root_path: &str) -> String {
    if let Ok(id) = conn.query_row(
        "SELECT id FROM projects WHERE root_path = ?1",
        params![root_path],
        |row| row.get::<_, String>(0),
    ) {
        return id;
    }

    let id = Uuid::new_v4().to_string();
    let ts = now();
    conn.execute(
        "INSERT INTO projects (id, root_path, name, created_at, updated_at, last_opened_at)
         VALUES (?1, ?2, ?3, ?4, ?4, ?4)",
        params![id, root_path, project_name(root_path), ts],
    )
    .expect("failed to create project");
    id
}

/// `root_path`'s project id if it has a row — never creates one, so it
/// works on `Db::reader`.
pub(super) fn existing_project_id(conn: &Connection, root_path: &str) -> Option<String> {
    conn.query_row(
        "SELECT id FROM projects WHERE root_path = ?1",
        params![root_path],
        |row| row.get::<_, String>(0),
    )
    .ok()
}

/// The project id a thread in `root_path` belongs to, created on first
/// use, or `None` for a projectless thread (`root_path` empty — see
/// `threads::ThreadSummary::project_root`), which has none.
pub(super) fn project_id_for(conn: &Connection, root_path: &str) -> Option<String> {
    (!root_path.is_empty()).then(|| ensure_project_connection(conn, root_path))
}

pub fn ensure_project(db: &Db, root_path: &str) -> String {
    let conn = db.0.lock().unwrap();
    ensure_project_connection(&conn, root_path)
}

/// The folder a project id belongs to — events about a board name its
/// project by root, since that's what the frontend keys everything on.
pub fn project_root_for_id(db: &Db, project_id: &str) -> Option<String> {
    let conn = db.0.lock().unwrap();
    conn.query_row(
        "SELECT root_path FROM projects WHERE id = ?1",
        params![project_id],
        |row| row.get(0),
    )
    .ok()
}

/// The project whose folder it is.
pub fn project_at(db: &Db, folder: &Path) -> Option<String> {
    existing_project_id(&db.reader(), folder.to_str()?)
}

pub fn touch_project(db: &Db, root_path: &str) {
    let conn = db.0.lock().unwrap();
    let ts = now();
    let _ = conn.execute(
        "UPDATE projects SET updated_at = ?1, last_opened_at = ?1 WHERE root_path = ?2",
        params![ts, root_path],
    );
}

/// Projects that match `filter`, a condition on `p`.
fn query_projects(
    conn: &Connection,
    filter: &str,
    params: impl rusqlite::Params,
) -> Vec<ProjectSummary> {
    let Ok(mut stmt) = conn.prepare(&format!(
        "SELECT p.id, p.root_path, p.name, p.created_at, p.updated_at, p.last_opened_at,
                p.icon_path, p.list_position, COALESCE(t.count, 0)
         FROM projects p
         LEFT JOIN (SELECT project_id, COUNT(*) AS count FROM threads
                    WHERE hidden = 0 GROUP BY project_id) t ON t.project_id = p.id
         WHERE {filter}
         ORDER BY COALESCE(p.last_opened_at, p.updated_at) DESC"
    )) else {
        return vec![];
    };
    stmt.query_map(params, |row| {
        Ok(ProjectSummary {
            id: row.get(0)?,
            root_path: row.get(1)?,
            name: row.get(2)?,
            created_at: row.get(3)?,
            updated_at: row.get(4)?,
            last_opened_at: row.get(5)?,
            icon_path: row.get(6)?,
            list_position: row.get(7)?,
            thread_count: row.get(8)?,
        })
    })
    .map(|rows| rows.filter_map(Result::ok).collect())
    .unwrap_or_default()
}

/// Every project there ever was, the one opened last first.
/// `projects::list` has the ones the user sees.
pub fn list_projects(db: &Db) -> Vec<ProjectSummary> {
    query_projects(&db.reader(), "1", params![])
}

pub fn get_project(db: &Db, project_id: &str) -> Option<ProjectSummary> {
    query_projects(&db.reader(), "p.id = ?1", params![project_id])
        .into_iter()
        .next()
}

/// The folder of the project opened last.
pub fn last_opened_project(db: &Db) -> Option<String> {
    list_projects(db).into_iter().next().map(|p| p.root_path)
}

/// Lists them after those that are, in this order. One that's listed stays
/// where it is.
pub fn add_projects(db: &Db, root_paths: &[String]) {
    let conn = db.0.lock().unwrap();
    for root in root_paths {
        let id = ensure_project_connection(&conn, root);
        let _ = conn.execute(
            "UPDATE projects SET list_position =
                 (SELECT COALESCE(MAX(list_position), 0) + 1 FROM projects)
             WHERE id = ?1 AND list_position IS NULL",
            params![id],
        );
    }
}

/// Lists exactly these, in this order.
pub fn reorder_projects(db: &Db, project_ids: &[String]) -> Result<(), String> {
    let conn = db.0.lock().unwrap();
    let work = || {
        let tx = conn.unchecked_transaction()?;
        tx.execute("UPDATE projects SET list_position = NULL", [])?;
        for (at, id) in project_ids.iter().enumerate() {
            tx.execute(
                "UPDATE projects SET list_position = ?1 WHERE id = ?2",
                params![at as i64 + 1, id],
            )?;
        }
        tx.commit()
    };
    work().map_err(|e| e.to_string())
}

pub fn rename_project(db: &Db, project_id: &str, name: &str) -> Result<(), String> {
    let conn = db.0.lock().unwrap();
    conn.execute(
        "UPDATE projects SET name = ?1 WHERE id = ?2",
        params![name, project_id],
    )
    .map(|_| ())
    .map_err(|e| e.to_string())
}

/// It's no longer listed, and what was written for its next thread is gone. Its
/// row stays, with its id.
pub fn unlist_project(db: &Db, project_id: &str) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "UPDATE projects SET list_position = NULL WHERE id = ?1",
        params![project_id],
    );
    super::drafts::delete_project_draft(&conn, project_id);
}

/// Every thread of the project but the hidden ones, which go with the one they
/// belong to (`db::delete_thread`).
pub fn project_thread_ids(db: &Db, project_id: &str) -> Vec<String> {
    let conn = db.reader();
    let Ok(mut stmt) = conn.prepare("SELECT id FROM threads WHERE project_id = ?1 AND hidden = 0")
    else {
        return vec![];
    };
    stmt.query_map(params![project_id], |row| row.get(0))
        .map(|rows| rows.filter_map(Result::ok).collect())
        .unwrap_or_default()
}

/// Every project's root and the icon found for it last, as
/// `(root, icon_path)` — what `project_icon::refresh_all` looks again for.
pub fn project_icons(db: &Db) -> Vec<(String, Option<String>)> {
    let conn = db.reader();
    let Ok(mut stmt) = conn.prepare("SELECT root_path, icon_path FROM projects") else {
        return vec![];
    };
    stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .map(|rows| rows.filter_map(Result::ok).collect())
        .unwrap_or_default()
}

/// Whether `root_path`'s folder has been looked in for an icon.
pub fn project_icon_checked(db: &Db, root_path: &str) -> bool {
    let conn = db.reader();
    conn.query_row(
        "SELECT icon_checked_at IS NOT NULL FROM projects WHERE root_path = ?1",
        params![root_path],
        |row| row.get(0),
    )
    .unwrap_or(false)
}

/// Records what looking in `root_path`'s folder for an icon found.
pub fn set_project_icon(db: &Db, root_path: &str, icon_path: Option<&str>) {
    let conn = db.0.lock().unwrap();
    let _ = conn.execute(
        "UPDATE projects SET icon_path = ?1, icon_checked_at = ?2 WHERE root_path = ?3",
        params![icon_path, now(), root_path],
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_db() -> Db {
        let path = crate::test_support::scratch_dir()
            .join(format!("ai-leash-project-test-{}.db", Uuid::new_v4()));
        Db::open(path)
    }

    #[test]
    fn ensure_project_reuses_identity_for_the_same_root() {
        let db = temp_db();
        let first = ensure_project(&db, "/workspace/app");
        let second = ensure_project(&db, "/workspace/app");

        assert_eq!(first, second);
        let projects = list_projects(&db);
        assert_eq!(projects.len(), 1);
        assert_eq!(projects[0].root_path, "/workspace/app");
        assert_eq!(projects[0].name, "app");
    }

    #[test]
    fn listed_projects_keep_the_order_they_were_added_in() {
        let db = temp_db();
        let listed = || {
            let mut listed = list_projects(&db);
            listed.retain(|p| p.list_position.is_some());
            listed.sort_by_key(|p| p.list_position);
            listed.into_iter().map(|p| p.name).collect::<Vec<_>>()
        };
        ensure_project(&db, "/code/only-opened");
        add_projects(&db, &["/code/b".into(), "/code/a".into()]);
        add_projects(&db, &["/code/a".into(), "/code/c".into()]);
        assert_eq!(listed(), ["b", "a", "c"]);
        // Added again, it goes last.
        unlist_project(&db, &ensure_project(&db, "/code/b"));
        assert_eq!(listed(), ["a", "c"]);
        add_projects(&db, &["/code/b".into()]);
        assert_eq!(listed(), ["a", "c", "b"]);
    }
}
