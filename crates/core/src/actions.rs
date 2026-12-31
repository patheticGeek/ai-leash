//! User-defined named commands run in the background ("Actions" — e.g. `dev` ->
//! `npm run dev`), persisted per-project in `.ai-leash/actions.json`
//! (git-shareable, same convention as `context.rs`'s memory files) and
//! runnable both by a client (the `actions.…` methods) and by an agent (native
//! tools.rs arms, and via `mcp_bridge` for ACP agents). At most one live run
//! per action — see `run_action`'s doc comment.
//!
//! The topic `actions` has a checkout's, each with how its last run goes; what
//! a run says is its terminal's (`terminals.rs`).

use crate::app_context::AppContext;
use crate::checkouts;
use crate::db;
use crate::host::{blocking, Answer, Caller, Follow, Handle, Held, Join};
use crate::pty;
use crate::run::{self, Run, RunHandle, STOP_GRACE};
use crate::state::AppState;
use crate::tools::MAX_TOOL_OUTPUT;
use crate::watch::{self, Change};
use ai_leash_protocol::actions::*;
use ai_leash_protocol::checkouts::CheckoutRef;
use ai_leash_protocol::envelope::HostError;
use ai_leash_protocol::host::{Empty, Topic};
use ai_leash_protocol::registry::*;
use serde::{Deserialize, Serialize};
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex as StdMutex};
use uuid::Uuid;

#[derive(Clone, Serialize, Deserialize)]
pub struct ActionDef {
    pub id: String,
    pub name: String,
    pub command: String,
}

/// An Action of the checkout in `root` was changed, or its run was.
fn changed(state: &AppState, root: &Path) {
    if let Some(watch) = watch::shown(state, root) {
        watch.tell(&Change::Actions);
    }
}

fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn actions_path(root: &Path) -> PathBuf {
    root.join(".ai-leash").join("actions.json")
}

pub fn load_actions(root: &Path) -> Vec<ActionDef> {
    std::fs::read_to_string(actions_path(root))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

/// As they are, to be changed and saved again. What can't be read is for
/// somebody to mend: saved over, all that's in it would be gone.
fn load_to_change(root: &Path) -> Result<Vec<ActionDef>, String> {
    let why = match std::fs::read_to_string(actions_path(root)) {
        Ok(text) => match serde_json::from_str(&text) {
            Ok(actions) => return Ok(actions),
            Err(e) => e.to_string(),
        },
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => e.to_string(),
    };
    Err(format!(
        "Nothing was changed: .ai-leash/actions.json can't be read ({why}). Correct it first."
    ))
}

/// All at once, so that nobody reads half of them, and a full disk leaves those
/// there were.
fn save_actions(root: &Path, actions: &[ActionDef]) -> Result<(), String> {
    let path = actions_path(root);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    // Where it is, if it's a link.
    let path = path.canonicalize().unwrap_or(path);
    let json = serde_json::to_string_pretty(actions).map_err(|e| e.to_string())?;
    let new = path.with_extension(format!("{}.tmp", Uuid::new_v4()));
    let write = || {
        std::fs::write(&new, json)?;
        if let Ok(there) = std::fs::metadata(&path) {
            std::fs::set_permissions(&new, there.permissions())?;
        }
        std::fs::rename(&new, &path)
    };
    let written = write().map_err(|e| e.to_string());
    written.inspect_err(|_| drop(std::fs::remove_file(&new)))
}

/// Changes the Actions of the checkout in `root`, one change after the other:
/// each to what the one before made of them.
fn change<R>(
    state: &AppState,
    root: &Path,
    change: impl FnOnce(&mut Vec<ActionDef>) -> Answer<R>,
) -> Answer<R> {
    let lock = state.runs.changing(root);
    let _changing = lock.lock().unwrap();
    let mut defs = load_to_change(root)?;
    let result = change(&mut defs)?;
    save_actions(root, &defs)?;
    Ok(result)
}

/// The latest run of the Action called `key` in `root`, to wait on.
pub(crate) fn run_named(state: &AppState, root: &Path, key: &str) -> Option<RunHandle> {
    let defs = load_actions(root);
    run_of(state, root, &find_def(&defs, key).ok()?.id)
}

fn find_def<'a>(defs: &'a [ActionDef], key: &str) -> Result<&'a ActionDef, String> {
    defs.iter()
        .find(|a| a.id == key || a.name == key)
        .ok_or_else(|| format!("no action named `{key}`"))
}

/// `AppState.runs`' key — the checkout is part of it, not just the action
/// id, because `.ai-leash/actions.json` is a real tracked file: two
/// worktrees of the same project can each have their own copy (same ids,
/// until one diverges), and a run started in one must never show as running
/// for a thread pinned to the other.
fn run_key(root: &Path, action_id: &str) -> (String, String) {
    (root.display().to_string(), action_id.to_string())
}

/// The latest run of an Action of the checkout in `root`, if it was run.
pub(crate) fn run_of(state: &AppState, root: &Path, action_id: &str) -> Option<RunHandle> {
    state.runs.get(&run_key(root, action_id))
}

/// Starts an action's command in a background pty, unless it's already
/// running — re-running a live action is a deliberate no-op (not a
/// restart), so a stray duplicate call (agent or user) can't kill a
/// mid-flight process like a dev server out from under itself. Explicit
/// `stop_action` + `run_action` restarts it. A finished run is replaced by
/// the new one.
pub fn run_action(ctx: &AppContext, root: &Path, key: &str) -> Result<String, String> {
    let defs = load_actions(root);
    let def = find_def(&defs, key)?.clone();

    let state = &ctx.state;
    let key = run_key(root, &def.id);
    let _starting = state.runs.starting.lock().unwrap();
    if let Some(run) = state.runs.get(&key) {
        let run = run.lock().unwrap();
        if run.is_running() {
            return Ok(format!(
                "Action `{}` is already running (run {}).",
                def.name, run.id
            ));
        }
    }

    let run_id = Uuid::new_v4().to_string();
    let mut run = Run::new(run_id.clone(), now());
    run.command = Some(def.command.clone());
    let run: RunHandle = Arc::new(StdMutex::new(run));
    let (say_state, say_run) = (state.clone(), run.clone());
    let (end_state, end_run, end_root) = (state.clone(), run.clone(), root.to_path_buf());
    let pty_id = pty::spawn_command_pty(
        ctx,
        Some(root.display().to_string()),
        &def.command,
        Box::new(move |chunk| run::say(&say_state, &say_run, chunk)),
        Box::new(move |code| {
            run::ended(&end_state, &end_run, |run| {
                if !run.finish(code, now()) {
                    run.finish_stopped(code);
                }
            });
            changed(&end_state, &end_root);
        }),
    )?;
    run::started(state, &run, pty_id);

    // For an agent's runs too (native tool or MCP bridge).
    db::set_last_run_action(&state.db, &key.0, &key.1);
    state.runs.insert(key, run);
    changed(state, root);

    Ok(format!("Started action `{}` (run {run_id}).", def.name))
}

/// Kills the running process but keeps the run (now `stopped`), so its
/// output stays readable with `read_action`. The pty handle stays until the
/// process has actually ended, so `run_action`'s exit callback can record
/// its exit code and end the output with an `[action stopped]` line (see
/// `Run::finish_stopped`); if the output never ends (something still holds
/// the pty open), the handle is dropped after `STOP_GRACE` and the line
/// gets an unknown code instead.
pub fn stop_action(ctx: &AppContext, root: &Path, key: &str) -> Result<String, String> {
    let defs = load_actions(root);
    let def = find_def(&defs, key)?;

    let state = &ctx.state;
    let key = run_key(root, &def.id);
    let Some(run) = state.runs.get(&key) else {
        return Ok(format!("Action `{}` is not running.", def.name));
    };
    Ok(match stop(state, root, &run) {
        true => format!("Stopped action `{}`.", def.name),
        false => format!("Action `{}` is not running.", def.name),
    })
}

/// Stops `run`, of an Action of the checkout in `root`. False if it had ended.
fn stop(state: &AppState, root: &Path, run: &RunHandle) -> bool {
    let pty_id = run::change(state, run, |run| {
        let is_running = run.is_running();
        if is_running {
            run.mark_stopped(now());
        }
        is_running.then(|| run.pty_id.clone())
    });
    let Some(pty_id) = pty_id else {
        return false;
    };
    changed(state, root);
    pty::kill_child(state, &pty_id);
    let (state, run) = (state.clone(), run.clone());
    std::thread::spawn(move || {
        std::thread::sleep(STOP_GRACE);
        if run::change(&state, &run, |run| run.finish_stopped(None)) {
            pty::kill(&state, &pty_id);
        }
    });
    true
}

/// Stops the Actions of every checkout that `is_there`. Those it stopped.
pub(crate) fn stop_in(state: &AppState, is_there: impl Fn(&Path) -> bool) -> Vec<RunHandle> {
    let _starting = state.runs.starting.lock().unwrap();
    let all = state.runs.with_folders().into_iter();
    let stopped = all.filter(|(folder, run)| is_there(folder) && stop(state, folder, run));
    stopped.map(|(_, run)| run).collect()
}

/// Text summary for the agent-facing `list_actions` tool.
pub fn list_actions_status(ctx: &AppContext, root: &Path) -> String {
    let defs = load_actions(root);
    if defs.is_empty() {
        return "No actions defined for this project.".to_string();
    }
    let state = &ctx.state;
    defs.iter()
        .map(|def| {
            let status = state
                .runs
                .get(&run_key(root, &def.id))
                .map(|r| r.lock().unwrap().describe_status())
                .unwrap_or_else(|| "not run yet".to_string());
            format!("- {} ({status}): {}", def.name, def.command)
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// The agent-facing `read_action`: a status header, then the captured
/// output from byte offset `since` on (everything still held if `None`).
/// Output beyond the tool-output cap keeps its *end* — the newest lines are
/// the ones that say whether a dev server is up or a build failed — and the
/// header gives the offsets so the agent can page or poll for only new
/// output next time.
pub fn read_action_output(
    ctx: &AppContext,
    root: &Path,
    key: &str,
    since: Option<u64>,
) -> Result<String, String> {
    let defs = load_actions(root);
    let def = find_def(&defs, key)?;
    let state = &ctx.state;
    let run = state
        .runs
        .get(&run_key(root, &def.id))
        .ok_or_else(|| format!("Action `{}` hasn't been run yet.", def.name))?;
    let run = run.lock().unwrap();
    let end = run.output.end();
    let (mut from, bytes) = run.output.since(since);
    let mut text = String::from_utf8_lossy(bytes).into_owned();
    let mut notes = Vec::new();
    if since.is_some_and(|s| s < from) {
        notes.push("older output was already discarded".to_string());
    }
    if text.len() > MAX_TOOL_OUTPUT {
        let mut cut = text.len() - MAX_TOOL_OUTPUT;
        while !text.is_char_boundary(cut) {
            cut += 1;
        }
        text.drain(..cut);
        from = end - text.len() as u64;
        notes.push("only the newest part is shown".to_string());
    }
    let mut header = format!(
        "Status: {} (run {})\nOutput bytes {from}-{end}",
        run.describe_status(),
        run.id
    );
    if !notes.is_empty() {
        header.push_str(&format!(" ({})", notes.join("; ")));
    }
    header.push_str(&format!(
        ". Call read_action with since={end} to read only newer output."
    ));
    Ok(format!("{header}\n---\n{text}"))
}

/// Agent-facing counterpart to `actions.create`, gated behind the same
/// write/edit permission prompt as `write_file`/`edit_file` (see
/// `tools.rs`'s `create_action` arm) — unlike `run_action`/`stop_action`,
/// this introduces a *new* command the user hasn't vetted yet.
pub fn create_action_tool(
    ctx: &AppContext,
    root: &Path,
    name: &str,
    command: &str,
) -> Result<String, String> {
    let def = create(&ctx.state, root, name.to_string(), command.to_string());
    let def = def.map_err(|e| e.message)?;
    Ok(format!(
        "Created action `{}` ({}). Run it with run_action.",
        def.name, def.command
    ))
}

fn create(state: &AppState, root: &Path, name: String, command: String) -> Answer<ActionDef> {
    let def = ActionDef {
        id: Uuid::new_v4().to_string(),
        name,
        command,
    };
    change(state, root, |defs| {
        defs.push(def.clone());
        Ok(())
    })?;
    changed(state, root);
    Ok(def)
}

// --- What clients call ---

fn action(state: &AppState, root: &Path, last_run: Option<&str>, def: ActionDef) -> Action {
    let run = state.runs.get(&run_key(root, &def.id));
    let run = run.map(|run| {
        let run = run.lock().unwrap();
        ActionRun {
            terminal_id: run.id.clone(),
            status: run.status.into(),
            exit_code: run.exit_code,
            started_at: run.started_at,
            ended_at: run.ended_at,
        }
    });
    Action {
        is_last_run: last_run == Some(&def.id),
        id: def.id,
        name: def.name,
        command: def.command,
        run,
    }
}

fn list(state: &AppState, root: &Path) -> Vec<Action> {
    let last_run = db::get_last_run_action(&state.db, &root.display().to_string());
    let defs = load_actions(root).into_iter();
    defs.map(|def| action(state, root, last_run.as_deref(), def))
        .collect()
}

fn unknown() -> HostError {
    HostError::not_found("That Action is gone.")
}

/// The Action with this id, as it is now.
fn get(state: &AppState, root: &Path, id: &str) -> Answer<Action> {
    let mut all = list(state, root).into_iter();
    all.find(|action| action.id == id).ok_or_else(unknown)
}

fn written(text: String) -> Answer<String> {
    let text = text.trim();
    if text.is_empty() {
        let blank = "An Action needs a name and a command.";
        return Err(HostError::invalid_params(blank));
    }
    Ok(text.to_string())
}

fn update(state: &AppState, root: &Path, p: UpdateActionParams) -> Answer<()> {
    let (name, command) = (
        p.name.map(written).transpose()?,
        p.command.map(written).transpose()?,
    );
    change(state, root, |defs| {
        let mut all = defs.iter_mut();
        let def = all.find(|def| def.id == p.action_id).ok_or_else(unknown)?;
        def.name = name.unwrap_or(std::mem::take(&mut def.name));
        def.command = command.unwrap_or(std::mem::take(&mut def.command));
        Ok(())
    })?;
    changed(state, root);
    Ok(())
}

fn delete(ctx: &AppContext, root: &Path, id: &str) -> Answer<()> {
    let state = &ctx.state;
    change(state, root, |defs| {
        if !defs.iter().any(|def| def.id == id) {
            return Err(unknown());
        }
        stop_action(ctx, root, id)?;
        defs.retain(|def| def.id != id);
        Ok(())
    })?;
    db::clear_last_run_action(&state.db, &root.display().to_string(), id);
    state.runs.remove(&run_key(root, id));
    changed(state, root);
    Ok(())
}

/// Does `work` in the folder of the checkout.
async fn within<R: Send + 'static>(
    ctx: &AppContext,
    caller: &Caller,
    at: &CheckoutRef,
    work: impl FnOnce(&AppContext, &Path) -> Answer<R> + Send + 'static,
) -> Answer<R> {
    let (ctx, caller, at) = (ctx.clone(), caller.clone(), at.clone());
    blocking(move || work(&ctx, &checkouts::for_files(&ctx.state, &caller, &at)?)).await
}

/// Whether Actions may be others after `change`: also when somebody edited their
/// file.
fn is_about_actions(change: &Change) -> bool {
    match change {
        Change::Actions | Change::Files(None) => true,
        Change::Files(Some(folders)) => folders.contains(".ai-leash"),
        Change::Git => false,
    }
}

impl Follow for ActionsTopic {
    fn stream(at: &CheckoutRef) -> String {
        checkouts::stream(at)
    }

    async fn hold(ctx: &AppContext, at: &CheckoutRef) -> Answer<Held> {
        let stream = checkouts::stream(at);
        within(ctx, &Caller::Window, at, move |ctx, folder| {
            let who = format!("{} {stream}", Self::NAME);
            let (telling, about) = (ctx.state.downgrade(), folder.to_path_buf());
            let hearing = watch::hear(&ctx.state, folder, who, move |change| {
                let state = telling.upgrade().filter(|_| is_about_actions(change));
                let Some(state) = state else {
                    return;
                };
                let _told = state.runs.told.lock().unwrap();
                let actions = list(&state, &about);
                let event = ActionsEvent::Changed { actions };
                state.topics.tell::<Self>(&stream, event);
            });
            Ok(Some(Box::new(hearing) as Box<_>))
        })
        .await
    }

    async fn state(ctx: &AppContext, caller: &Caller, at: &CheckoutRef) -> Answer<Actions> {
        within(ctx, caller, at, |ctx, folder| {
            let actions = list(&ctx.state, folder);
            Ok(Actions { actions })
        })
        .await
    }

    fn join(waiting: &mut ActionsEvent, next: ActionsEvent) -> Join<ActionsEvent> {
        // Each has them all.
        *waiting = next;
        Join::Joined
    }
}

impl Handle for ActionsCreate {
    async fn handle(ctx: &AppContext, by: &Caller, p: CreateActionParams) -> Answer<ActionResult> {
        within(ctx, by, &p.checkout.clone(), |ctx, folder| {
            let (name, command) = (written(p.name)?, written(p.command)?);
            let def = create(&ctx.state, folder, name, command)?;
            let action = action(&ctx.state, folder, None, def);
            Ok(ActionResult { action })
        })
        .await
    }
}

impl Handle for ActionsUpdate {
    async fn handle(ctx: &AppContext, by: &Caller, p: UpdateActionParams) -> Answer<Empty> {
        within(ctx, by, &p.checkout.clone(), |ctx, folder| {
            update(&ctx.state, folder, p)?;
            Ok(Empty {})
        })
        .await
    }
}

impl Handle for ActionsDelete {
    async fn handle(ctx: &AppContext, by: &Caller, p: ActionParams) -> Answer<Empty> {
        within(ctx, by, &p.checkout.clone(), move |ctx, folder| {
            delete(ctx, folder, &p.action_id)?;
            Ok(Empty {})
        })
        .await
    }
}

impl Handle for ActionsRun {
    async fn handle(ctx: &AppContext, by: &Caller, p: ActionParams) -> Answer<ActionResult> {
        within(ctx, by, &p.checkout.clone(), move |ctx, folder| {
            // By its id, or another with that for a name would run.
            get(&ctx.state, folder, &p.action_id)?;
            run_action(ctx, folder, &p.action_id)?;
            let action = get(&ctx.state, folder, &p.action_id)?;
            Ok(ActionResult { action })
        })
        .await
    }
}

impl Handle for ActionsStop {
    async fn handle(ctx: &AppContext, by: &Caller, p: ActionParams) -> Answer<Empty> {
        within(ctx, by, &p.checkout.clone(), move |ctx, folder| {
            get(&ctx.state, folder, &p.action_id)?;
            stop_action(ctx, folder, &p.action_id)?;
            Ok(Empty {})
        })
        .await
    }
}

/// App exit: what still runs ends with it. A `npm run dev` that the user forgot
/// about would go on unseen.
pub fn kill_all(state: &AppState) {
    for run in state.runs.all() {
        let pty_id = {
            let run = run.lock().unwrap();
            run.is_running().then(|| run.pty_id.clone())
        };
        if let Some(pty_id) = pty_id {
            pty::kill(state, &pty_id);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root() -> PathBuf {
        let path = crate::test_support::scratch_dir()
            .join(format!("ai-leash-actions-test-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&path).unwrap();
        path
    }

    #[test]
    fn load_actions_is_empty_for_a_project_with_no_actions_file() {
        assert!(load_actions(&temp_root()).is_empty());
    }

    #[test]
    fn save_and_load_round_trips_defined_actions() {
        let root = temp_root();
        let defs = vec![
            ActionDef {
                id: "id-1".into(),
                name: "dev".into(),
                command: "npm run dev".into(),
            },
            ActionDef {
                id: "id-2".into(),
                name: "test".into(),
                command: "npm test".into(),
            },
        ];
        save_actions(&root, &defs).unwrap();

        let loaded = load_actions(&root);
        assert_eq!(loaded.len(), 2);
        assert_eq!(loaded[0].name, "dev");
        assert_eq!(loaded[0].command, "npm run dev");
        assert_eq!(loaded[1].id, "id-2");
    }

    #[test]
    fn load_actions_treats_corrupt_json_as_empty_rather_than_panicking() {
        let root = temp_root();
        std::fs::create_dir_all(root.join(".ai-leash")).unwrap();
        std::fs::write(root.join(".ai-leash/actions.json"), "not json").unwrap();
        assert!(load_actions(&root).is_empty());
    }

    #[test]
    fn changes_at_the_same_time_are_all_kept() {
        let t = crate::app_context::tests::test_context();
        let (ctx, state, root) = (&t.ctx, &t.ctx.state, &temp_root());
        std::thread::scope(|scope| {
            for i in 0..16 {
                let make = move || create(state, root, i.to_string(), "true".into()).unwrap();
                scope.spawn(make);
            }
        });
        let defs = load_actions(root);
        assert_eq!(defs.len(), 16);
        std::thread::scope(|scope| {
            for (i, def) in defs.iter().enumerate() {
                scope.spawn(move || match i % 2 {
                    0 => delete(ctx, root, &def.id).unwrap(),
                    _ => {
                        let command = Some("false".into());
                        let params = UpdateActionParams {
                            checkout: Default::default(),
                            action_id: def.id.clone(),
                            name: None,
                            command,
                        };
                        update(state, root, params).unwrap();
                    }
                });
            }
        });
        let left = load_actions(root);
        assert_eq!(left.len(), 8);
        assert!(left.iter().all(|def| def.command == "false"));
        // Nothing else stays there.
        let files = std::fs::read_dir(root.join(".ai-leash")).unwrap();
        assert_eq!(files.count(), 1);
    }

    #[test]
    fn a_file_that_does_not_parse_is_not_saved_over() {
        let t = crate::app_context::tests::test_context();
        let (state, root) = (&t.ctx.state, &temp_root());
        let def = create(state, root, "dev".into(), "true".into()).unwrap();
        let broken = r#"[{ "id": "1", "name": "dev", }]"#;
        std::fs::write(actions_path(root), broken).unwrap();
        let params = UpdateActionParams {
            checkout: Default::default(),
            action_id: def.id.clone(),
            name: Some("x".into()),
            command: None,
        };
        let refused = [
            create(state, root, "x".into(), "true".into()).map(drop),
            update(state, root, params),
            delete(&t.ctx, root, &def.id),
        ];
        for refused in refused {
            let message = refused.unwrap_err().message;
            assert!(message.contains(".ai-leash/actions.json"), "{message}");
            assert!(message.contains("line 1 column"), "{message}");
        }
        let there = std::fs::read_to_string(actions_path(root)).unwrap();
        assert_eq!(there, broken);
    }

    #[test]
    fn find_def_resolves_by_either_id_or_name() {
        let defs = vec![ActionDef {
            id: "abc-123".into(),
            name: "dev".into(),
            command: "npm run dev".into(),
        }];
        assert_eq!(find_def(&defs, "abc-123").unwrap().name, "dev");
        assert_eq!(find_def(&defs, "dev").unwrap().id, "abc-123");
        assert!(find_def(&defs, "no-such-action").is_err());
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_client_makes_runs_and_deletes_an_action() {
        use crate::app_context::tests::test_context;
        use crate::test_support::{ask, follow, phone, temp_repo};
        use ai_leash_protocol::envelope::ErrorCode;
        use ai_leash_protocol::host::Access;
        use serde_json::{json, Value};

        let t = test_context();
        let root = temp_repo();
        let project = db::ensure_project(t.ctx.db(), root.to_str().unwrap());
        let checkout = json!({ "projectId": project });
        let by = &phone(Access::ReadWrite);
        let mut following = follow(&t.ctx, phone(Access::Read), "actions", checkout.clone());
        assert_eq!(following.next().await.0, json!({ "actions": [] }));

        let make = |name: &str| json!({ "checkout": checkout, "name": name, "command": "cat" });
        let blank = ask(&t.ctx, by, "actions.create", make(" ")).await;
        assert_eq!(blank.unwrap_err().code, ErrorCode::InvalidParams);
        let refused = ask(&t.ctx, &phone(Access::Read), "actions.create", make("x")).await;
        assert_eq!(refused.unwrap_err().code, ErrorCode::NotAllowed);
        let made = ask(&t.ctx, by, "actions.create", make(" cat ")).await;
        let made = made.unwrap()["action"].clone();
        let id = made["id"].as_str().unwrap();
        assert_eq!(made, json!({ "id": id, "name": "cat", "command": "cat" }));
        let has = |event: &Value, wanted: &Value| event["actions"] == json!([wanted]);
        following.until(|event| has(event, &made)).await;

        // Run twice, it goes on.
        let at = json!({ "checkout": checkout, "actionId": id });
        let run = ask(&t.ctx, by, "actions.run", at.clone()).await.unwrap();
        let again = ask(&t.ctx, by, "actions.run", at.clone()).await.unwrap();
        let run = &run["action"];
        assert_eq!(again["action"]["run"], run["run"]);
        assert_eq!(run["run"]["status"], "running");
        assert_eq!(run["isLastRun"], true);
        following.until(|event| has(event, run)).await;

        // It has a terminal.
        let terminal = json!({ "terminalId": run["run"]["terminalId"] });
        let mut typed = terminal.clone();
        typed["text"] = json!("hi\r");
        ask(&t.ctx, by, "terminals.write", typed).await.unwrap();
        let mut says = follow(&t.ctx, phone(Access::Read), "terminal", terminal);
        assert_eq!(says.next().await.0["info"]["command"], "cat");

        // Another command is for its next run.
        let mut update = at.clone();
        update["command"] = json!("true");
        ask(&t.ctx, by, "actions.update", update).await.unwrap();
        let updated = |event: &Value| event["actions"][0]["command"] == "true";
        let updated = following.until(updated).await;
        assert_eq!(updated["actions"][0]["name"], "cat");
        assert_eq!(updated["actions"][0]["run"]["status"], "running");

        ask(&t.ctx, by, "actions.stop", at.clone()).await.unwrap();
        let stopped = |event: &Value| event["actions"][0]["run"]["status"] == "stopped";
        following.until(stopped).await;
        says.until(|event| event["info"]["status"] == "stopped")
            .await;

        // One that ends by itself lets go of its process.
        ask(&t.ctx, by, "actions.run", at.clone()).await.unwrap();
        let exited = |event: &Value| event["actions"][0]["run"]["status"] == "exited";
        let exited = following.until(exited).await;
        assert_eq!(exited["actions"][0]["run"]["exitCode"], 0);

        ask(&t.ctx, by, "actions.delete", at.clone()).await.unwrap();
        following.until(|event| event["actions"] == json!([])).await;
        let gone = ask(&t.ctx, by, "actions.run", at).await.unwrap_err();
        assert_eq!(gone.code, ErrorCode::NotFound);

        // Somebody else edits their file.
        let defs = r#"[{ "id": "1", "name": "dev", "command": "npm run dev" }]"#;
        std::fs::write(actions_path(&root), defs).unwrap();
        let edited = |event: &Value| event["actions"][0]["name"] == "dev";
        following.until(edited).await;
    }
}
