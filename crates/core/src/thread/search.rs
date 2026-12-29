//! Finding threads by what the list says of them (`threads.search`).

use super::list::{cursor, narrowed, read_cursor, threads};
use crate::app_context::AppContext;
use crate::db::{self, ThreadSummary};
use crate::host::{blocking, paging::page, Answer, Caller, Handle};
use crate::state::AppState;
use ai_leash_protocol::registry::*;
use ai_leash_protocol::threads::*;
use nucleo_matcher::pattern::{AtomKind, CaseMatching, Normalization, Pattern};
use std::cmp::Reverse;
use std::collections::HashMap;

/// Where the list has it.
fn place(updated_at: i64, id: &str) -> (Reverse<i64>, &str) {
    (Reverse(updated_at), id)
}

/// Finds whatever a client's own search could (`fuzzyMatch.ts`), which ranks
/// it: both are fzf's matching, a word at a time, for which `-` and the like
/// only separate words.
struct Search {
    matcher: nucleo_matcher::Matcher,
    pattern: Pattern,
    buf: Vec<char>,
}

impl Search {
    fn new(query: &str) -> Self {
        let words = query.replace(['-', '_', '/', '.', '#'], " ");
        Self {
            matcher: nucleo_matcher::Matcher::new(nucleo_matcher::Config::DEFAULT),
            pattern: Pattern::new(
                &words,
                CaseMatching::Ignore,
                Normalization::Smart,
                AtomKind::Fuzzy,
            ),
            buf: Vec::new(),
        }
    }

    fn finds(&mut self, text: &str) -> bool {
        let hay = nucleo_matcher::Utf32Str::new(text, &mut self.buf);
        self.pattern.score(hay, &mut self.matcher).is_some()
    }
}

fn search(state: &AppState, caller: &Caller, p: &SearchThreadsParams) -> Answer<FoundThreads> {
    let after = p.cursor.as_deref().map(read_cursor).transpose()?;
    let after = after.map(|(at, id)| place(at, id));
    let projects = db::list_projects(&state.db).into_iter();
    let names: HashMap<_, _> = projects.map(|p| (p.id, p.name)).collect();
    let mut search = Search::new(&p.query);
    let is_found = |t: &ThreadSummary| {
        let title = t.title.as_deref().unwrap_or_default();
        let project = t.project_id.as_ref().and_then(|id| names.get(id));
        // As a client names what's in none.
        let project = project.map_or("No project", String::as_str);
        // By its tasks' IDs, whatever they're called now.
        let named = |task: &LinkedTask| {
            let label = task.label.as_deref().unwrap_or_default();
            format!("{} {label}", db::task_label(task.number))
        };
        let tasks: Vec<String> = t.linked_tasks.iter().map(named).collect();
        search.finds(&format!("{title} {project} {}", tasks.join(" ")))
    };
    let filter = p.filter.clone().unwrap_or_default();
    let narrowed = narrowed(state, &filter);
    let mut rows = db::list_narrowed_threads(&state.db, &narrowed, filter.is_done);
    rows.retain(|t| after.is_none_or(|after| place(t.updated_at, &t.id) > after));
    rows.retain(is_found);
    let (threads, has_more) = page(caller, threads(state, rows).into_iter());
    let next_cursor = threads.last().filter(|_| has_more);
    Ok(FoundThreads {
        next_cursor: next_cursor.map(|t| cursor(t.updated_at, &t.id)),
        threads,
    })
}

impl Handle for ThreadsSearch {
    async fn handle(
        ctx: &AppContext,
        caller: &Caller,
        p: SearchThreadsParams,
    ) -> Answer<FoundThreads> {
        let (ctx, caller) = (ctx.clone(), caller.clone());
        blocking(move || search(&ctx.state, &caller, &p)).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_context::tests::test_context;
    use crate::host::paging::MAX_BYTES;
    use ai_leash_protocol::host::Access;

    #[test]
    fn threads_are_found_by_title_project_and_task() {
        let t = test_context();
        let db = t.ctx.db();
        for (id, folder, title) in [
            ("a", "/code/ai-leash", "Add a dark theme"),
            ("b", "", "Café menu"),
            ("c", "", "Rename the cart"),
        ] {
            db::create_thread(db, id, folder, None);
            db::set_thread_title(db, id, Some(title));
        }
        db::set_thread_done(db, "a", true).unwrap();
        let task = db::create_task(
            db,
            "/code/ai-leash",
            db::NewTask {
                title: "Menu".into(),
                label: Some("ENG-482".into()),
                ..Default::default()
            },
        );
        db::set_task_thread(db, &task.unwrap().id, Some("b"), false);
        let found = |query: &str| -> String {
            let params = SearchThreadsParams {
                query: query.into(),
                ..Default::default()
            };
            let mut found = search(&t.ctx.state, &Caller::Window, &params).unwrap();
            found.threads.sort_by(|a, b| a.id.cmp(&b.id));
            found.threads.into_iter().map(|t| t.id).collect()
        };
        for (query, ids) in [
            ("DARK", "a"),
            ("theme ai_leash", "a"),
            ("drk thm", "a"),
            ("cafe", "b"),
            ("task #1", "b"),
            ("eng-482", "b"),
            ("no project", "bc"),
            ("zzz", ""),
            ("dark cart", ""),
            (" ", "abc"),
        ] {
            assert_eq!(found(query), ids, "{query}");
        }
    }

    #[test]
    fn what_is_found_is_narrowed_down() {
        let t = test_context();
        let db = t.ctx.db();
        for (id, folder) in [("a", "/code/shop"), ("b", "/code/shop"), ("c", "")] {
            db::create_thread(db, id, folder, None);
            db::set_thread_title(db, id, Some("Fix the cart"));
        }
        db::set_thread_done(db, "a", true).unwrap();
        db::set_pending_rate_limit(db, "c", i64::MAX, "Later");
        let shop = db::ensure_project(db, "/code/shop");
        let found = |filter: serde_json::Value| -> String {
            let params = SearchThreadsParams {
                query: "cart".into(),
                filter: Some(serde_json::from_value(filter).unwrap()),
                ..Default::default()
            };
            let mut found = search(&t.ctx.state, &Caller::Window, &params).unwrap();
            found.threads.sort_by(|a, b| a.id.cmp(&b.id));
            found.threads.into_iter().map(|t| t.id).collect()
        };
        for (filter, ids) in [
            (serde_json::json!({}), "abc"),
            (serde_json::json!({ "status": ["idle"] }), "ab"),
            (serde_json::json!({ "status": ["rate_limited"] }), "c"),
            (serde_json::json!({ "isDone": true }), "a"),
            (serde_json::json!({ "isDone": false }), "bc"),
            (serde_json::json!({ "projectId": shop }), "ab"),
            (
                serde_json::json!({ "projectId": shop, "isDone": false }),
                "b",
            ),
            (
                serde_json::json!({ "status": ["idle"], "isDone": true, "projectId": shop }),
                "a",
            ),
        ] {
            assert_eq!(found(filter.clone()), ids, "{filter}");
        }
    }

    #[test]
    fn a_phone_gets_them_by_page() {
        let t = test_context();
        let db = t.ctx.db();
        for id in ["a", "b", "c"] {
            db::create_thread(db, id, "", None);
            db::set_thread_title(db, id, Some(&"x".repeat(MAX_BYTES / 2)));
        }
        let phone = Caller::Phone {
            id: "p".into(),
            access: Access::Read,
        };
        let mut params = SearchThreadsParams::default();
        let mut found = String::new();
        loop {
            let page = search(&t.ctx.state, &phone, &params).unwrap();
            assert_eq!(page.threads.len(), 1);
            found += &page.threads[0].id;
            params.cursor = page.next_cursor;
            if params.cursor.is_none() {
                break;
            }
        }
        assert_eq!(found, "abc");
    }
}
