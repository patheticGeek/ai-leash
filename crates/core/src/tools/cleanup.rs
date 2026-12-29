//! `set_needs_cleanup`: the agent says whether its thread left something behind
//! that has to be reverted or removed, so that the user is asked before the
//! thread is marked as done (`board/lifecycle.rs`). What that is, the agent
//! finds in the thread itself. Offered natively and over the MCP bridge, to
//! every thread but the project thread, which is never done.

use crate::app_context::AppContext;
use crate::thread::cleanup;
use serde_json::{json, Value};

pub fn set_needs_cleanup_def() -> Value {
    json!({
        "name": "set_needs_cleanup",
        "description": "Say whether this thread left something that has to be reverted or removed before it's done. Set it to true as soon as you make something outside your task's own changes that can't stay: extra worktrees or branches, temporary files, database changes, services you started. Set it to false once nothing is left that has to go. The worktree this thread works in may stay if it holds work: tell the user so. While it's true, the user is asked before the thread is marked as done, and can have you clean up; you then do that as you see fit, from what was done in this thread. A sub-agent or a side thread sets it for the thread it belongs to, and can't clear it. Not for work that's meant to stay.",
        "parameters": {
            "type": "object",
            "properties": {
                "needs_cleanup": {
                    "type": "boolean",
                    "description": "true: something is left to clean up. false: nothing is left that has to go."
                }
            },
            "required": ["needs_cleanup"]
        }
    })
}

pub fn set_needs_cleanup(
    ctx: &AppContext,
    thread_id: &str,
    args: &Value,
) -> Result<String, String> {
    let needs_cleanup = args.get("needs_cleanup").and_then(Value::as_bool);
    let needs_cleanup = needs_cleanup.ok_or("`needs_cleanup` must be true or false")?;
    let keeper = cleanup::keeper(ctx.db(), thread_id).ok_or("this thread is gone")?;
    if keeper.role.as_deref() == Some("project") {
        return Err("The project thread is never marked as done, so nobody would be asked about this. Clean up now, or say what's left.".into());
    }
    let is_own = keeper.id == thread_id;
    if !needs_cleanup && !is_own {
        return Err("Only the thread you belong to can clear this, as others may have left something too. Say in your reply what you cleaned up.".into());
    }
    cleanup::set(ctx, &keeper.id, needs_cleanup);
    Ok(match (needs_cleanup, is_own) {
        (true, true) => "Noted: the user is asked before this thread is done. Set it to false once everything is cleaned up.",
        (true, false) => "Noted for the thread you belong to. Say in your reply what you left, and where: its agent cleans it up.",
        (false, _) => "Noted: nothing is left to clean up.",
    }
    .into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_context::tests::test_context;
    use crate::db;

    #[test]
    fn only_the_thread_itself_clears_what_others_set() {
        let t = test_context();
        let (ctx, db) = (&t.ctx, t.ctx.db());
        assert!(db::create_thread(db, "main", "/proj", None));
        db::record_sub_agent_started(db, "sub", "main", "look", "m", None);
        db::ensure_side_thread(db, "side", "main").unwrap();
        let set = |id: &str, needed: bool| {
            set_needs_cleanup(ctx, id, &json!({ "needs_cleanup": needed }))
        };
        let is_set = |id: &str| db::get_thread(db, id).unwrap().needs_cleanup;

        for id in ["main", "sub", "side"] {
            assert!(!is_set("main"));
            set(id, true).unwrap();
            assert!(is_set("main"), "{id}");
            if id != "main" {
                assert!(!is_set(id));
                let why = set(id, false).unwrap_err();
                assert!(why.contains("the thread you belong to"), "{why}");
                assert!(is_set("main"));
            }
            set("main", false).unwrap();
        }
        assert!(set_needs_cleanup(ctx, "main", &json!({})).is_err());
    }

    #[test]
    fn the_project_thread_has_no_flag() {
        let t = test_context();
        let id = db::ensure_project_thread(t.ctx.db(), "/proj");
        db::record_sub_agent_started(t.ctx.db(), "sub", &id, "look", "m", None);
        for id in [id.as_str(), "sub"] {
            let args = json!({ "needs_cleanup": true });
            let why = set_needs_cleanup(&t.ctx, id, &args).unwrap_err();
            assert!(why.contains("never marked as done"), "{why}");
        }
    }
}
