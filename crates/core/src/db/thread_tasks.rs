//! The tasks a thread works on: none, one or several, and a task can be in
//! several threads. They're all the same to the board. `tasks.thread_id` only
//! says which thread was made for the task, and so has a worktree that goes
//! once it's done, and instructions that name the task.

use super::Db;
use ai_leash_protocol::board::LinkedThread;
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
/// on its project's board. The project thread plans tasks for others to work
/// on, so it has none.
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
    let project = "SELECT count(*) FROM threads WHERE id = ?1 AND role = 'project' AND ?2 != ''";
    if !linked.is_empty() && count(project, "-")? > 0 {
        return Err("The project thread plans tasks for other threads to work on, so none are linked to it.".into());
    }
    for task_id in linked {
        let here = "SELECT count(*) FROM tasks t JOIN threads c ON c.project_id = t.project_id
                    WHERE c.id = ?1 AND t.id = ?2";
        if count(here, task_id)? == 0 {
            return Err("That task isn't on this thread's board.".into());
        }
        link(&tx, thread_id, task_id).map_err(|e| e.to_string())?;
    }
    for task_id in unlinked {
        for sql in [
            "DELETE FROM thread_tasks WHERE thread_id = ?1 AND task_id = ?2",
            "UPDATE tasks SET thread_id = NULL, started_by_project = 0
             WHERE thread_id = ?1 AND id = ?2",
        ] {
            tx.execute(sql, params![thread_id, task_id])
                .map_err(|e| e.to_string())?;
        }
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

/// Those that aren't done, the last linked first.
pub fn open_threads_of_task(db: &Db, task_id: &str) -> Vec<String> {
    ids(
        db,
        "SELECT c.id FROM thread_tasks l JOIN threads c ON c.id = l.thread_id
         WHERE l.task_id = ?1 AND c.done = 0 ORDER BY l.rowid DESC",
        task_id,
    )
}

/// The threads of each of a project's tasks, or only of `task_id`, in the
/// order of `BoardTask.threads`.
pub fn threads_on_board(
    db: &Db,
    project_id: &str,
    task_id: Option<&str>,
) -> HashMap<String, Vec<LinkedThread>> {
    let conn = db.reader();
    let mut threads: HashMap<String, Vec<LinkedThread>> = HashMap::new();
    let Ok(mut stmt) = conn.prepare(
        "SELECT t.id, c.id, c.title, c.done FROM tasks t
         JOIN thread_tasks l ON l.task_id = t.id
         JOIN threads c ON c.id = l.thread_id
         WHERE t.project_id = ?1 AND (?2 IS NULL OR t.id = ?2)
         ORDER BY c.done, l.rowid DESC",
    ) else {
        return threads;
    };
    let rows = stmt.query_map(params![project_id, task_id], |row| {
        let thread = LinkedThread {
            id: row.get(1)?,
            title: row.get(2)?,
            is_done: row.get(3)?,
        };
        Ok((row.get::<_, String>(0)?, thread))
    });
    for (task, thread) in rows.into_iter().flatten().flatten() {
        threads.entry(task).or_default().push(thread);
    }
    threads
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
    fn a_task_has_all_its_threads_those_that_go_on_first() {
        let path = crate::test_support::scratch_dir().join("board-threads.db");
        let db = Db::open(path);
        for id in ["own", "one", "two"] {
            create_thread(&db, id, "/proj", None);
        }
        let new = NewTask {
            title: "a".into(),
            ..Default::default()
        };
        let a = create_task(&db, "/proj", new).unwrap();
        let shown = || -> Vec<String> {
            let mut all = threads_on_board(&db, &a.project_id, Some(&a.id));
            let threads = all.remove(&a.id).unwrap_or_default();
            threads.into_iter().map(|t| t.id).collect()
        };
        assert!(shown().is_empty());
        super::super::set_task_thread(&db, &a.id, Some("own"), false);
        for thread in ["one", "two"] {
            link_tasks(&db, thread, std::slice::from_ref(&a.id), &[]).unwrap();
        }
        assert_eq!(shown(), ["two", "one", "own"]);
        set_thread_done(&db, "two", true).unwrap();
        assert_eq!(shown(), ["one", "own", "two"]);
        assert_eq!(open_threads_of_task(&db, &a.id), ["one", "own"]);

        let project = ensure_project_thread(&db, "/proj");
        assert!(link_tasks(&db, &project, std::slice::from_ref(&a.id), &[]).is_err());
    }

    #[test]
    fn a_thread_works_on_several_tasks() {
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
        assert!(link_tasks(&db, "t", &[elsewhere], std::slice::from_ref(&b)).is_err());
        assert_eq!(linked(), ["a", "c", "b"]);

        link_tasks(&db, "t", &[], std::slice::from_ref(&c)).unwrap();
        assert_eq!(open_tasks_of_thread(&db, "t"), [a.clone(), b.clone()]);
        delete_task(&db, &b);
        assert_eq!(linked(), ["a"]);
        // The one it was started for is no different.
        link_tasks(&db, "t", &[], std::slice::from_ref(&a)).unwrap();
        assert!(linked().is_empty());
        assert_eq!(crate::db::get_task(&db, &a).unwrap().thread_id, None);
    }
}
