//! The tasks a thread works on: none, one or several, and a task can be in
//! several threads. The one it was started for (`tasks.thread_id`) is always
//! among them.

use super::Db;
use ai_leash_protocol::threads::LinkedTask;
use rusqlite::{params, Connection};
use std::collections::HashMap;

/// A thread's tasks in the order they were linked, as JSON: a column of the
/// query that lists threads as `c`.
pub(super) const LINKED_TASKS: &str = "(SELECT json_group_array(json_object( \
         'id', x.id, 'number', x.number, 'label', x.label, 'title', x.title)) \
     FROM (SELECT k.id, k.number, k.label, k.title FROM thread_tasks l \
           JOIN tasks k ON k.id = l.task_id \
           WHERE l.thread_id = c.id ORDER BY l.position, k.number) x)";

pub(super) fn from_column(value: Option<String>) -> Vec<LinkedTask> {
    value
        .and_then(|v| serde_json::from_str(&v).ok())
        .unwrap_or_default()
}

pub(super) fn link(conn: &Connection, thread_id: &str, task_id: &str) -> rusqlite::Result<usize> {
    conn.execute(
        "INSERT OR IGNORE INTO thread_tasks (thread_id, task_id, position)
         SELECT ?1, ?2, coalesce(MAX(position) + 1, 0) FROM thread_tasks WHERE thread_id = ?1",
        params![thread_id, task_id],
    )
}

/// Links and unlinks a thread's tasks: all of it, or nothing. They have to be
/// on its project's board, and the one it was started for stays linked.
pub fn link_tasks(
    db: &Db,
    thread_id: &str,
    linked: &[String],
    unlinked: &[String],
) -> Result<(), String> {
    let mut conn = db.0.lock().unwrap();
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let count = |sql: &str, task_id: &str| {
        tx.query_row(sql, params![thread_id, task_id], |r| r.get::<_, i64>(0))
            .map_err(|e| e.to_string())
    };
    for task_id in linked {
        let here = "SELECT count(*) FROM tasks t JOIN threads c ON c.project_id = t.project_id
                    WHERE c.id = ?1 AND t.id = ?2";
        if count(here, task_id)? == 0 {
            return Err("That task isn't on this thread's board.".into());
        }
        link(&tx, thread_id, task_id).map_err(|e| e.to_string())?;
    }
    for task_id in unlinked {
        let own = "SELECT count(*) FROM tasks WHERE thread_id = ?1 AND id = ?2";
        if count(own, task_id)? > 0 {
            return Err("This thread was started for that task, so it stays linked.".into());
        }
        tx.execute(
            "DELETE FROM thread_tasks WHERE thread_id = ?1 AND task_id = ?2",
            params![thread_id, task_id],
        )
        .map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())
}

fn ids(db: &Db, sql: &str, id: &str) -> Vec<String> {
    let conn = db.0.lock().unwrap();
    let Ok(mut stmt) = conn.prepare(sql) else {
        return vec![];
    };
    stmt.query_map(params![id], |r| r.get(0))
        .map(|rows| rows.filter_map(Result::ok).collect())
        .unwrap_or_default()
}

/// The threads a task is linked to.
pub fn threads_of_task(db: &Db, task_id: &str) -> Vec<String> {
    ids(
        db,
        "SELECT thread_id FROM thread_tasks WHERE task_id = ?1",
        task_id,
    )
}

/// The thread each task of a project shows on the board, or only `task_id`'s:
/// the one it was started for, else the last it was linked to. An open task
/// leaves out linked threads that are done, so it can be started again, and
/// the project thread, which plans tasks rather than working on them.
pub fn threads_on_board(
    db: &Db,
    project_id: &str,
    task_id: Option<&str>,
) -> HashMap<String, String> {
    let conn = db.reader();
    let Ok(mut stmt) = conn.prepare(
        "SELECT t.id, c.id FROM tasks t
         JOIN thread_tasks l ON l.task_id = t.id
         JOIN threads c ON c.id = l.thread_id
         WHERE t.project_id = ?1 AND (?2 IS NULL OR t.id = ?2)
           AND (c.id IS t.thread_id
                OR (c.role IS NOT 'project' AND (c.done = 0 OR t.status = 'done')))
         ORDER BY c.id IS t.thread_id, l.rowid",
    ) else {
        return HashMap::new();
    };
    // The last one of a task is the one that's kept.
    stmt.query_map(params![project_id, task_id], |r| Ok((r.get(0)?, r.get(1)?)))
        .map(|rows| rows.filter_map(Result::ok).collect())
        .unwrap_or_default()
}

/// A thread's tasks that aren't in Done.
pub fn open_tasks_of_thread(db: &Db, thread_id: &str) -> Vec<String> {
    ids(
        db,
        "SELECT t.id FROM thread_tasks l JOIN tasks t ON t.id = l.task_id
         WHERE l.thread_id = ?1 AND t.status != 'done' ORDER BY l.position",
        thread_id,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{
        create_task, create_thread, delete_task, ensure_project_thread, get_thread,
        set_thread_done, NewTask,
    };

    #[test]
    fn a_linked_task_shows_the_thread_that_works_on_it() {
        let path = crate::test_support::scratch_dir().join("board-threads.db");
        let db = Db::open(path);
        for id in ["own", "one", "two"] {
            create_thread(&db, id, "/proj", None);
        }
        let task = |title: &str| {
            let new = NewTask {
                title: title.into(),
                ..Default::default()
            };
            create_task(&db, "/proj", new).unwrap()
        };
        let (a, b) = (task("a"), task("b"));
        let shown = |id: &str| threads_on_board(&db, &a.project_id, Some(id)).remove(id);
        super::super::set_task_thread(&db, &a.id, Some("own"), false);
        assert_eq!(shown(&b.id), None);

        for thread in ["one", "two"] {
            link_tasks(&db, thread, &[a.id.clone(), b.id.clone()], &[]).unwrap();
        }
        let all = threads_on_board(&db, &a.project_id, None);
        assert_eq!((&*all[&a.id], &*all[&b.id]), ("own", "two"));

        // One that's done no longer works on it.
        set_thread_done(&db, "two", true).unwrap();
        assert_eq!(shown(&b.id).as_deref(), Some("one"));
        set_thread_done(&db, "one", true).unwrap();
        assert_eq!(shown(&b.id), None);

        let project = ensure_project_thread(&db, "/proj");
        link_tasks(&db, &project, std::slice::from_ref(&b.id), &[]).unwrap();
        assert_eq!(shown(&b.id), None);
    }

    #[test]
    fn a_thread_works_on_several_tasks_and_keeps_the_one_it_was_started_for() {
        let path = crate::test_support::scratch_dir().join("links.db");
        let db = Db::open(path);
        create_thread(&db, "t", "/proj", None);
        let task = |root: &str, title: &str| {
            let new = NewTask {
                title: title.into(),
                ..Default::default()
            };
            create_task(&db, root, new).unwrap().id
        };
        let (a, b, c) = (task("/proj", "a"), task("/proj", "b"), task("/proj", "c"));
        let elsewhere = task("/other", "x");
        let linked = || -> Vec<String> {
            let thread = get_thread(&db, "t").unwrap();
            thread.linked_tasks.into_iter().map(|t| t.title).collect()
        };
        super::super::set_task_thread(&db, &a, Some("t"), false);
        link_tasks(&db, "t", &[c.clone(), b.clone(), c.clone()], &[]).unwrap();
        assert_eq!(linked(), ["a", "c", "b"]);
        assert_eq!(threads_of_task(&db, &b), ["t"]);

        // All of it or nothing.
        assert!(link_tasks(&db, "t", &[], &[b.clone(), a.clone()]).is_err());
        assert!(link_tasks(&db, "t", &[elsewhere], std::slice::from_ref(&b)).is_err());
        assert_eq!(linked(), ["a", "c", "b"]);

        link_tasks(&db, "t", &[], std::slice::from_ref(&c)).unwrap();
        assert_eq!(open_tasks_of_thread(&db, "t"), [a, b.clone()]);
        delete_task(&db, &b);
        assert_eq!(linked(), ["a"]);
    }
}
