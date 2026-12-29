use crate::app_context::AppContext;
use crate::checkouts;
use crate::db;
use crate::host::{self, Answer, Caller, Handle};
use crate::platform::NoWindow;
use crate::state::{blocking, AppState, ThreadRoot};
use ai_leash_protocol::checkouts::CheckoutRef;
use ai_leash_protocol::composer::StartingContext;
use ai_leash_protocol::registry::ComposerStartingContext;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// `resolve_within_root`'s, of a path that leads out of the root.
pub(crate) const OUTSIDE_ROOT_ERROR: &str = "path escapes project root";

pub fn resolve_within_root(root: &Path, requested: &str) -> Result<PathBuf, String> {
    let candidate = PathBuf::from(requested);
    let joined = if candidate.is_absolute() {
        candidate
    } else {
        root.join(candidate)
    };
    let root_canonical = root.canonicalize().map_err(|e| e.to_string())?;
    let canonical = if joined.exists() {
        joined.canonicalize().map_err(|e| e.to_string())?
    } else {
        let parent = joined.parent().ok_or("invalid path")?;
        let parent_canonical = parent.canonicalize().map_err(|e| e.to_string())?;
        parent_canonical.join(joined.file_name().ok_or("invalid path")?)
    };
    if !canonical.starts_with(&root_canonical) {
        return Err(OUTSIDE_ROOT_ERROR.into());
    }
    Ok(canonical)
}

/// The thread a running sub-agent works for (see
/// `AppState::sub_agent_parents`); none for any other thread. What a
/// sub-agent asks the user is shown there.
pub fn owner_thread_id(state: &AppState, thread_id: &str) -> Option<String> {
    let parents = state.sub_agent_parents.lock().unwrap();
    parents.get(thread_id).cloned()
}

/// The top-level thread `thread_id` belongs to: its parent if it's a
/// running sub-agent, else itself.
/// Sub-agents are capped one level deep, so one hop is always enough.
pub fn top_level_thread_id(state: &AppState, thread_id: &str) -> String {
    owner_thread_id(state, thread_id).unwrap_or_else(|| thread_id.to_string())
}

/// Ties a running sub-agent to its parent in `AppState::sub_agent_parents`
/// for as long as it lives — dropping it (normal finish, error, cancel, or a
/// panic unwinding the task) removes the entry, so no exit path can leak one.
pub struct SubAgentLink {
    state: AppState,
    sub_thread_id: String,
}

impl SubAgentLink {
    pub fn new(state: &AppState, owner_thread_id: &str, sub_thread_id: &str) -> Self {
        state
            .sub_agent_parents
            .lock()
            .unwrap()
            .insert(sub_thread_id.to_string(), owner_thread_id.to_string());
        Self {
            state: state.clone(),
            sub_thread_id: sub_thread_id.to_string(),
        }
    }
}

impl Drop for SubAgentLink {
    fn drop(&mut self) {
        if let Ok(mut parents) = self.state.sub_agent_parents.lock() {
            parents.remove(&self.sub_thread_id);
        }
        crate::browser::rest(&self.state, &self.sub_thread_id);
    }
}

pub struct ThreadRootInfo {
    /// Where the agent's tools/shell/ACP subprocess actually run — the
    /// thread's worktree if it has one, else the primary checkout.
    pub cwd: PathBuf,
    /// The primary repo root, regardless of `cwd` — used for project
    /// identity/grouping (`threads.project_root`), never for the
    /// agent's actual working directory.
    pub project_root: PathBuf,
}

/// Where projectless threads run (an empty `threads.project_root`, see
/// `thread_context::ThreadKind::Projectless`): the user's home directory.
pub fn threads_root() -> PathBuf {
    dirs::home_dir().unwrap_or_else(std::env::temp_dir)
}

/// Resolves `thread_id`'s own checkout: the one it was given in this run, else
/// its saved row's — its own project and worktree, or `threads_root` for a
/// projectless thread. A running sub-agent's is the one it was started in, or
/// its owner's once that's gone.
pub fn get_thread_root(state: &AppState, thread_id: &str) -> Result<ThreadRootInfo, String> {
    let owner = owner_thread_id(state, thread_id);
    let own = owner.as_ref().and_then(|_| {
        let folder = db::thread_worktree(&state.db, thread_id).map(PathBuf::from);
        folder.filter(|folder| folder.is_dir())
    });
    let key = owner.unwrap_or_else(|| thread_id.to_string());
    let known = state.thread_roots.lock().unwrap().get(&key).cloned();
    let root = match known {
        Some(root) => root,
        None => {
            let row = db::get_thread(&state.db, &key).ok_or("That thread is gone.")?;
            ThreadRoot::for_row(&row.project_root, row.worktree_path.as_deref())
        }
    };
    Ok(ThreadRootInfo {
        cwd: own.unwrap_or(root.cwd),
        project_root: root.project_root,
    })
}

/// Convenience for the common case (tool execution, ACP subprocess cwd):
/// just the effective working directory, not the full identity info.
pub fn get_thread_cwd(state: &AppState, thread_id: &str) -> Result<PathBuf, String> {
    Ok(get_thread_root(state, thread_id)?.cwd)
}

/// Writes `contents` to a path the user picked in a native Save dialog (an
/// HTML preview's "Save as file") — unlike `files.write`, not confined
/// to the checkout, since the user chose where it goes.
pub async fn save_text_file_as(path: String, contents: String) -> Result<(), String> {
    blocking(move || std::fs::write(path, contents).map_err(|e| e.to_string())).await
}

/// Launches the user's configured IDE command (`code`, `zed`, `code -n`, ...)
/// on a project/worktree directory. The command string is shell-split so
/// flags work, but never run through a shell — the path is appended as one
/// literal argument. IDE launcher CLIs normally hand off to the running (or
/// a freshly started) GUI and exit within moments, so this waits briefly to
/// surface a failed launch (missing binary, non-zero exit + stderr); one
/// that's still running after the grace period is assumed to *be* the IDE
/// and is left running, reaped by a background thread.
pub async fn open_in_ide(command: String, path: String) -> Result<(), String> {
    let mut parts = shlex::split(&command)
        .ok_or_else(|| "IDE command has unbalanced quotes".to_string())?
        .into_iter();
    let program = parts
        .next()
        .ok_or_else(|| "no IDE command configured".to_string())?;
    let exe = crate::platform::resolve_program(std::path::Path::new(&program));
    let mut child = std::process::Command::new(exe)
        .no_window()
        .args(parts)
        .arg(&path)
        .current_dir(&path)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .map_err(|e| format!("failed to run `{program}`: {e}"))?;

    tokio::task::spawn_blocking(move || {
        let deadline = Instant::now() + Duration::from_secs(3);
        loop {
            match child.try_wait() {
                Ok(Some(status)) if status.success() => return Ok(()),
                Ok(Some(status)) => {
                    let mut stderr = String::new();
                    if let Some(mut pipe) = child.stderr.take() {
                        use std::io::Read;
                        let _ = pipe.read_to_string(&mut stderr);
                    }
                    let stderr = stderr.trim();
                    return Err(if stderr.is_empty() {
                        format!("`{program}` exited with {status}")
                    } else {
                        format!("`{program}` exited with {status}: {stderr}")
                    });
                }
                Ok(None) if Instant::now() >= deadline => {
                    // Drop the pipe so a chatty long-running IDE can't block
                    // on a full stderr buffer nobody reads.
                    drop(child.stderr.take());
                    std::thread::spawn(move || {
                        let _ = child.wait();
                    });
                    return Ok(());
                }
                Ok(None) => std::thread::sleep(Duration::from_millis(50)),
                Err(e) => return Err(e.to_string()),
            }
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

impl Handle for ComposerStartingContext {
    async fn handle(ctx: &AppContext, _: &Caller, at: CheckoutRef) -> Answer<StartingContext> {
        let ctx = ctx.clone();
        host::blocking(move || {
            let root = checkouts::resolve(&ctx.state, &at)?;
            // The home folder's own files aren't a project's.
            let has_project = !root.project_root.as_os_str().is_empty();
            let root = has_project.then_some(root.cwd.as_path());
            Ok(crate::context::starting_context(&ctx.paths, root))
        })
        .await
    }
}

/// Whether `thread_id` belongs to a project — false for a projectless thread
/// and its sub-agents and side threads (see `ThreadKind::Projectless`).
pub fn thread_has_project(state: &AppState, thread_id: &str) -> bool {
    get_thread_root(state, thread_id).is_ok_and(|root| !root.project_root.as_os_str().is_empty())
}

#[cfg(test)]
mod tests {
    /// A thread reached from Rust before the frontend opened it runs in its
    /// own saved project, not in the project that happens to be open.
    #[test]
    fn unopened_thread_uses_its_saved_project_not_the_open_one() {
        let state = crate::thread::tests::test_state();
        let base = crate::test_support::scratch_dir()
            .join(format!("ai-leash-root-{}", uuid::Uuid::new_v4()));
        let (open, saved) = (base.join("open"), base.join("saved"));
        std::fs::create_dir_all(&open).unwrap();
        std::fs::create_dir_all(&saved).unwrap();
        crate::db::touch_project(&state.db, &open.display().to_string());
        let message = crate::thread::ChatMessage {
            role: "user".into(),
            content: "hi".into(),
            tool_calls: None,
            attachments: Vec::new(),
        };
        crate::db::save_message(&state.db, "thread", &saved.display().to_string(), &message);
        crate::db::save_message(&state.db, "loose", "", &message);

        let root = super::get_thread_root(&state, "thread").unwrap();
        assert_eq!((root.cwd, root.project_root), (saved.clone(), saved));
        let loose = super::get_thread_root(&state, "loose").unwrap();
        assert_eq!(loose.cwd, super::threads_root());
        assert!(super::get_thread_root(&state, "new").is_err());
        std::fs::remove_dir_all(base).unwrap();
    }
}
