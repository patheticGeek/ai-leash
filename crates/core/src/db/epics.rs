//! `epics` table access — optional groups for a board's tasks (see
//! `tasks.rs`). Deleting an epic leaves its tasks on the board, ungrouped.

use super::projects::{ensure_project_connection, existing_project_id};
use super::{now, Db};
use rusqlite::{params, Connection, OptionalExtension, Row};
use uuid::Uuid;

/// Colours a new epic cycles through when it isn't given one, so
/// neighbouring epics are told apart without anyone picking.
const EPIC_COLORS: &[&str] = &[
    "#f97316", "#a855f7", "#22c55e", "#3b82f6", "#ec4899", "#eab308", "#14b8a6", "#ef4444",
];

#[derive(Clone, Debug, PartialEq)]
pub struct Epic {
    pub id: String,
    pub project_id: String,
    pub title: String,
    pub description: String,
    pub color: String,
    pub position: f64,
    pub archived: bool,
    pub created_at: i64,
    pub updated_at: i64,
    /// Its tasks by how they stand, however long ago they were done.
    pub open_count: usize,
    pub done_count: usize,
    pub dropped_count: usize,
    /// When one of its tasks last changed. None: it has none.
    pub last_change: Option<i64>,
}

const EPIC_COLUMNS: &str =
    "id, project_id, title, description, color, position, archived, created_at, updated_at, \
     (SELECT count(*) FROM tasks t WHERE t.epic_id = epics.id AND t.status != 'done'), \
     (SELECT count(*) FROM tasks t WHERE t.epic_id = epics.id AND t.status = 'done' AND NOT t.dropped), \
     (SELECT count(*) FROM tasks t WHERE t.epic_id = epics.id AND t.dropped), \
     (SELECT max(t.updated_at) FROM tasks t WHERE t.epic_id = epics.id)";

fn epic_from_row(row: &Row) -> rusqlite::Result<Epic> {
    Ok(Epic {
        id: row.get(0)?,
        project_id: row.get(1)?,
        title: row.get(2)?,
        description: row.get(3)?,
        color: row.get(4)?,
        position: row.get(5)?,
        archived: row.get(6)?,
        created_at: row.get(7)?,
        updated_at: row.get(8)?,
        open_count: row.get(9)?,
        done_count: row.get(10)?,
        dropped_count: row.get(11)?,
        last_change: row.get(12)?,
    })
}

#[derive(Default, Debug, Clone)]
pub struct NewEpic {
    pub title: String,
    pub description: String,
    pub color: Option<String>,
}

#[derive(Default, Debug, Clone)]
pub struct EpicPatch {
    pub title: Option<String>,
    pub description: Option<String>,
    pub color: Option<String>,
    pub archived: Option<bool>,
}

fn get_epic_connection(conn: &Connection, epic_id: &str) -> Option<Epic> {
    conn.query_row(
        &format!("SELECT {EPIC_COLUMNS} FROM epics WHERE id = ?1"),
        params![epic_id],
        epic_from_row,
    )
    .optional()
    .ok()
    .flatten()
}

/// Every epic on `project_root`'s board, archived ones included (the board
/// still needs their colour for tasks that point at them).
pub fn list_epics(db: &Db, project_root: &str) -> Vec<Epic> {
    let conn = db.reader();
    let Some(project_id) = existing_project_id(&conn, project_root) else {
        return vec![];
    };
    let Ok(mut stmt) = conn.prepare(&format!(
        "SELECT {EPIC_COLUMNS} FROM epics WHERE project_id = ?1 ORDER BY position"
    )) else {
        return vec![];
    };
    stmt.query_map(params![project_id], epic_from_row)
        .map(|rows| rows.filter_map(Result::ok).collect())
        .unwrap_or_default()
}

/// Finds an epic by id or (case-insensitively) by title — agents name epics
/// by title.
pub fn find_epic(db: &Db, project_root: &str, reference: &str) -> Option<Epic> {
    let reference = reference.trim();
    list_epics(db, project_root)
        .into_iter()
        .find(|e| e.id == reference || e.title.eq_ignore_ascii_case(reference))
}

pub fn create_epic(db: &Db, project_root: &str, new: NewEpic) -> Result<Epic, String> {
    let title = new.title.trim();
    if title.is_empty() {
        return Err("an epic needs a title".into());
    }
    let conn = db.0.lock().unwrap();
    let project_id = ensure_project_connection(&conn, project_root);
    let (count, max_position): (i64, Option<f64>) = conn
        .query_row(
            "SELECT count(*), MAX(position) FROM epics WHERE project_id = ?1",
            params![project_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|e| e.to_string())?;
    let color = new
        .color
        .unwrap_or_else(|| EPIC_COLORS[count as usize % EPIC_COLORS.len()].to_string());
    let id = Uuid::new_v4().to_string();
    let ts = now();
    conn.execute(
        "INSERT INTO epics
         (id, project_id, title, description, color, position, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
        params![
            id,
            project_id,
            title,
            new.description.trim(),
            color,
            max_position.unwrap_or(0.0) + 1.0,
            ts
        ],
    )
    .map_err(|e| e.to_string())?;
    get_epic_connection(&conn, &id).ok_or_else(|| "epic vanished after insert".into())
}

/// `None` when there's no such epic.
pub fn update_epic(db: &Db, epic_id: &str, patch: EpicPatch) -> Result<Option<Epic>, String> {
    let conn = db.0.lock().unwrap();
    let Some(current) = get_epic_connection(&conn, epic_id) else {
        return Ok(None);
    };
    let title = match patch.title.as_deref().map(str::trim) {
        Some("") => return Err("an epic needs a title".into()),
        Some(title) => title.to_string(),
        None => current.title,
    };
    conn.execute(
        "UPDATE epics SET title = ?2, description = ?3, color = ?4, archived = ?5,
             updated_at = ?6
         WHERE id = ?1",
        params![
            epic_id,
            title,
            patch
                .description
                .as_deref()
                .map_or(current.description.as_str(), str::trim),
            patch.color.unwrap_or(current.color),
            patch.archived.unwrap_or(current.archived),
            now()
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(get_epic_connection(&conn, epic_id))
}

/// Deletes an epic; its tasks stay, with no epic.
pub fn delete_epic(db: &Db, epic_id: &str) -> Option<Epic> {
    let conn = db.0.lock().unwrap();
    let epic = get_epic_connection(&conn, epic_id)?;
    let _ = conn.execute(
        "UPDATE tasks SET epic_id = NULL WHERE epic_id = ?1",
        params![epic_id],
    );
    let _ = conn.execute("DELETE FROM epics WHERE id = ?1", params![epic_id]);
    Some(epic)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_db() -> Db {
        let path =
            crate::test_support::scratch_dir().join(format!("ai-leash-test-{}.db", Uuid::new_v4()));
        Db::open(path)
    }

    fn new(title: &str) -> NewEpic {
        NewEpic {
            title: title.into(),
            ..Default::default()
        }
    }

    #[test]
    fn new_epics_get_distinct_colours_and_keep_creation_order() {
        let db = temp_db();
        let a = create_epic(&db, "/proj", new("a")).unwrap();
        let b = create_epic(&db, "/proj", new("b")).unwrap();
        assert_ne!(a.color, b.color);
        let titles: Vec<_> = list_epics(&db, "/proj")
            .into_iter()
            .map(|e| e.title)
            .collect();
        assert_eq!(titles, ["a", "b"]);
        assert!(list_epics(&db, "/other").is_empty());
    }

    #[test]
    fn find_epic_matches_id_or_title_case_insensitively() {
        let db = temp_db();
        let a = create_epic(&db, "/proj", new("Onboarding")).unwrap();
        assert_eq!(find_epic(&db, "/proj", "onboarding").unwrap().id, a.id);
        assert_eq!(find_epic(&db, "/proj", &a.id).unwrap().id, a.id);
        assert!(find_epic(&db, "/other", "onboarding").is_none());
    }

    #[test]
    fn update_epic_changes_only_what_it_is_given() {
        let db = temp_db();
        let a = create_epic(&db, "/proj", new("a")).unwrap();
        let updated = update_epic(
            &db,
            &a.id,
            EpicPatch {
                archived: Some(true),
                ..Default::default()
            },
        )
        .unwrap()
        .unwrap();
        assert!(updated.archived);
        assert_eq!((updated.title, updated.color), (a.title, a.color));
        assert!(update_epic(
            &db,
            &a.id,
            EpicPatch {
                title: Some(" ".into()),
                ..Default::default()
            }
        )
        .is_err());
    }

    #[test]
    fn an_epic_counts_its_tasks() {
        let db = temp_db();
        let epic = create_epic(&db, "/proj", new("a")).unwrap();
        assert_eq!((epic.open_count, epic.done_count), (0, 0));
        for (status, dropped) in [("todo", false), ("done", false), ("done", true)] {
            let task = super::super::NewTask {
                title: "t".into(),
                epic_id: Some(epic.id.clone()),
                ..Default::default()
            };
            let task = super::super::create_task(&db, "/proj", task).unwrap();
            if status == "done" {
                let place = super::super::DonePlace {
                    dropped,
                    ..Default::default()
                };
                super::super::finish_task_records(&db, &task.id, place, None, true).unwrap();
            }
        }
        let epic = list_epics(&db, "/proj").remove(0);
        let counts = (epic.open_count, epic.done_count, epic.dropped_count);
        assert_eq!(counts, (1, 1, 1));
        assert!(epic.last_change.is_some());
    }
}
