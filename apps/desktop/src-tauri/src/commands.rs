use crate::backend::presets;
use crate::db;
use crate::state::FsWatcher;
use crate::state::{blocking, off_main, AppState, ConversationRoot};
use notify::RecursiveMode;
use serde::Serialize;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectedAgentCli {
    pub id: String,
    pub label: String,
    pub command: String,
    pub installed: bool,
}

fn cli_is_available(executable: &str) -> bool {
    #[cfg(target_os = "windows")]
    let checker = "where";
    #[cfg(not(target_os = "windows"))]
    let checker = "which";
    std::process::Command::new(checker)
        .arg(executable)
        .output()
        .is_ok_and(|output| output.status.success())
}

#[tauri::command]
pub fn detect_agent_clis() -> Vec<DetectedAgentCli> {
    [
        (
            presets::CLAUDE_PRESET_ID,
            "Claude Code",
            // Our adapter runs the installed `claude`, which is also what
            // says Claude Code is set up. Settings > Agents can switch it
            // back to `presets::CLAUDE_AGENT_ACP_COMMAND`.
            presets::CLAUDE_ADAPTER_COMMAND,
            "claude",
        ),
        (
            presets::COPILOT_PRESET_ID,
            "GitHub Copilot",
            // Our adapter runs on the Copilot SDK's own runtime; an
            // installed `copilot` CLI still says the user has Copilot set
            // up (and signed in). Settings > Agents can switch it back to
            // `presets::COPILOT_CLI_COMMAND`.
            presets::COPILOT_ADAPTER_COMMAND,
            "copilot",
        ),
        (
            "acp-preset-gemini",
            "Gemini CLI",
            "gemini --experimental-acp",
            "gemini",
        ),
    ]
    .into_iter()
    .map(|(id, label, command, executable)| DetectedAgentCli {
        id: id.into(),
        label: label.into(),
        command: command.into(),
        installed: cli_is_available(executable),
    })
    .collect()
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DirEntryInfo {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    /// Whether the side panel can open it: always for a folder; for a file,
    /// `can_view_file`. The Files tab leaves the others unclickable.
    pub can_open: bool,
}

pub const IGNORED_NAMES: &[&str] = &[".git", "node_modules", "target", "dist"];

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
        return Err("path escapes project root".into());
    }
    Ok(canonical)
}

pub fn get_root_path(state: &AppState) -> Result<PathBuf, String> {
    state
        .project_root
        .lock()
        .unwrap()
        .clone()
        .ok_or_else(|| "no project open".to_string())
}

/// The top-level conversation `session_id` belongs to: its parent if it's a
/// running sub-agent (see `AppState::sub_agent_parents`), else itself.
/// Sub-agents are capped one level deep, and `conversation_roots` is keyed by
/// top-level id, so one hop is always enough.
pub fn top_level_session_id(state: &AppState, session_id: &str) -> String {
    state
        .sub_agent_parents
        .lock()
        .unwrap()
        .get(session_id)
        .cloned()
        .unwrap_or_else(|| session_id.to_string())
}

/// Ties a running sub-agent to its parent in `AppState::sub_agent_parents`
/// for as long as it lives — dropping it (normal finish, error, cancel, or a
/// panic unwinding the task) removes the entry, so no exit path can leak one.
pub struct SubAgentLink {
    app: AppHandle,
    sub_session_id: String,
}

impl SubAgentLink {
    pub fn new(app: &AppHandle, parent_session_id: &str, sub_session_id: &str) -> Self {
        app.state::<AppState>()
            .sub_agent_parents
            .lock()
            .unwrap()
            .insert(sub_session_id.to_string(), parent_session_id.to_string());
        Self {
            app: app.clone(),
            sub_session_id: sub_session_id.to_string(),
        }
    }
}

impl Drop for SubAgentLink {
    fn drop(&mut self) {
        if let Ok(mut parents) = self.app.state::<AppState>().sub_agent_parents.lock() {
            parents.remove(&self.sub_session_id);
        }
    }
}

pub struct ConversationRootInfo {
    /// Where the agent's tools/shell/ACP subprocess actually run — the
    /// conversation's worktree if it has one, else the primary checkout.
    pub cwd: PathBuf,
    /// The primary repo root, regardless of `cwd` — used for project
    /// identity/grouping (`conversations.project_root`), never for the
    /// agent's actual working directory.
    pub project_root: PathBuf,
}

/// Where projectless chats run (an empty `conversations.project_root`, see
/// `chat_context::ChatKind::Projectless`): the user's home directory.
pub fn chats_root() -> PathBuf {
    dirs::home_dir().unwrap_or_else(std::env::temp_dir)
}

/// `chats_root` for the frontend: the checkout a projectless chat shows.
#[tauri::command]
pub fn get_chats_root() -> String {
    chats_root().display().to_string()
}

/// Resolves `session_id`'s own checkout. A session that never called
/// `set_conversation_root` this run (a conversation reached from Rust before
/// anyone opened it: a rate-limit auto-resume, a queued message, a task
/// chat) falls back to its saved row — its own project and worktree, or
/// `chats_root` for a projectless chat — never to whatever project happens
/// to be open. Only a session with no row yet uses the global
/// `project_root`.
pub fn get_conversation_root(
    state: &AppState,
    session_id: &str,
) -> Result<ConversationRootInfo, String> {
    let key = top_level_session_id(state, session_id);
    if let Some(root) = state.conversation_roots.lock().unwrap().get(&key) {
        return Ok(ConversationRootInfo {
            cwd: root.cwd.clone(),
            project_root: root.project_root.clone(),
        });
    }
    if let Some(row) = db::get_conversation(&state.db, &key) {
        let root = ConversationRoot::for_row(&row.project_root, row.worktree_path.as_deref());
        return Ok(ConversationRootInfo {
            cwd: root.cwd,
            project_root: root.project_root,
        });
    }
    let root = get_root_path(state)?;
    Ok(ConversationRootInfo {
        cwd: root.clone(),
        project_root: root,
    })
}

/// Convenience for the common case (tool execution, ACP subprocess cwd):
/// just the effective working directory, not the full identity info.
pub fn get_session_root(state: &AppState, session_id: &str) -> Result<PathBuf, String> {
    Ok(get_conversation_root(state, session_id)?.cwd)
}

/// The checkout currently shown (see `AppState::view_root`), falling back
/// to the global `project_root` before anything has set one.
pub fn get_view_root(state: &AppState) -> Result<PathBuf, String> {
    if let Some(root) = state.view_root.lock().unwrap().clone() {
        return Ok(root);
    }
    get_root_path(state)
}

/// `session_id`'s checkout, or the one currently shown when there's no
/// session — the file editor and terminal in a still-unsent new thread.
fn get_session_or_view_root(state: &AppState, session_id: Option<&str>) -> Result<PathBuf, String> {
    match session_id {
        Some(id) => get_session_root(state, id),
        None => get_view_root(state),
    }
}

/// Shows `cwd` — points the file-tree watcher at it and makes it what
/// session-less file/terminal commands resolve against — without any
/// conversation behind it: how a still-unsent new thread (which has no
/// session id yet) picks its checkout. Nothing is persisted.
#[tauri::command]
pub fn set_view_root(app: AppHandle, state: State<AppState>, cwd: String) -> Result<(), String> {
    let cwd_path = PathBuf::from(&cwd);
    if !cwd_path.is_dir() {
        return Err("not a directory".into());
    }
    watch_checkout(app, &state, &cwd_path);
    *state.view_root.lock().unwrap() = Some(cwd_path);
    Ok(())
}

/// Locks in `session_id`'s checkout — called when a new thread's first
/// message is sent (with whichever checkout it had picked, before that send
/// can start an ACP subprocess against the wrong cwd), or an
/// already-started conversation is reopened (restoring whatever was
/// persisted). Idempotent: only drops an already-warmed ACP subprocess for
/// this session if `cwd` is *actually* changing — reopening a conversation
/// that's already generating in the background must not kill that live
/// connection just because it was reopened with its own, unchanged,
/// already-correct root.
///
/// Only `worktree_path` is ever persisted (`cwd` when it differs from
/// `project_root`, else `None`) — never a branch name, which can drift out
/// from under the app at any time (see `git.rs`'s module doc). A new thread
/// never calls this before its first message (it uses `set_view_root`), so
/// this always belongs to a real conversation.
///
/// Also (re)points the file-tree/editor watcher at `cwd` — see
/// `start_fs_watcher`'s doc comment. Every call site represents this
/// conversation becoming (or staying) the one currently shown, so this is
/// unconditional, not gated behind the ACP-session `changed` check below:
/// reopening an already-focused conversation with its own unchanged root
/// still means "the file tree should be looking at this cwd right now."
#[tauri::command]
pub async fn set_conversation_root(
    app: AppHandle,
    session_id: String,
    project_root: String,
    cwd: String,
) -> Result<(), String> {
    off_main(&app, move |app, state| {
        set_conversation_root_blocking(app, state, session_id, project_root, cwd)
    })
    .await
}

fn set_conversation_root_blocking(
    app: &AppHandle,
    state: &AppState,
    session_id: String,
    project_root: String,
    cwd: String,
) -> Result<(), String> {
    // A projectless chat (empty `project_root`) always runs in `chats_root`,
    // whatever `cwd` says.
    let cwd_path = if project_root.is_empty() {
        chats_root()
    } else {
        PathBuf::from(&cwd)
    };
    if !cwd_path.is_dir() {
        return Err("not a directory".into());
    }
    watch_checkout(app.clone(), state, &cwd_path);
    *state.view_root.lock().unwrap() = Some(cwd_path.clone());
    let project_root_path = PathBuf::from(&project_root);
    let mut roots = state.conversation_roots.lock().unwrap();
    let changed = roots.get(&session_id).is_some_and(|r| r.cwd != cwd_path);
    roots.insert(
        session_id.clone(),
        ConversationRoot {
            project_root: project_root_path,
            cwd: cwd_path,
        },
    );
    drop(roots);
    if changed {
        crate::backend::disconnect(state, &session_id);
    }
    let worktree_path = (!project_root.is_empty() && cwd != project_root).then_some(cwd.as_str());
    db::set_conversation_worktree(&state.db, &session_id, &project_root, worktree_path);
    Ok(())
}

/// Returns the project's stable UUID (`db::ensure_project`'s return value)
/// so the frontend can show/compare a real project identity instead of only
/// having the filesystem path — see `projectSlice.ts`'s `projectId`.
#[tauri::command]
pub async fn set_project_root(app: AppHandle, path: String) -> Result<String, String> {
    off_main(&app, move |app, state| {
        set_project_root_blocking(app, state, path)
    })
    .await
}

fn set_project_root_blocking(
    app: &AppHandle,
    state: &AppState,
    path: String,
) -> Result<String, String> {
    let p = PathBuf::from(&path);
    if !p.is_dir() {
        return Err("not a directory".into());
    }
    // Keep the selected path shape unchanged for the existing frontend
    // session keys; path normalization is a separate project-management step.
    let root = p;
    let root_string = root.display().to_string();
    let project_id = db::ensure_project(&state.db, &root_string);
    db::touch_project(&state.db, &root_string);
    *state.project_root.lock().unwrap() = Some(root);

    // First root of the process is the earliest point ACP catalog discovery
    // has anything to connect with — see `AppState.acp_catalog_refresh_started`'s
    // doc comment for why this, not `lib.rs`'s `.setup()` hook, is where the
    // background refresh gets kicked off.
    if !state
        .acp_catalog_refresh_started
        .swap(true, std::sync::atomic::Ordering::SeqCst)
    {
        tauri::async_runtime::spawn(crate::acp::refresh_acp_catalog_in_background(app.clone()));
    }
    Ok(project_id)
}

/// Watches a checkout recursively and tells the frontend to refresh the
/// file tree whenever anything changes underneath it — file edits from the
/// agent's tools, `git checkout`/builds run in the terminal, or changes made
/// outside the app entirely. Events are debounced (batched over a short
/// window) so a burst of changes (e.g. a build writing many files) triggers
/// one refresh instead of a flood of them, and carry the *directories* whose
/// listings actually changed (each event's own path's parent — a listing
/// changes when an entry is added/removed/renamed underneath it, not at the
/// entry's own path) as the event payload, so the frontend can invalidate
/// just those cached directory listings instead of every open one across
/// every project. Replacing `state.fs_watcher` (on the next call — see
/// `set_conversation_root`/`set_view_root`, the callers: one runs right
/// after `set_project_root` whenever a conversation or new thread becomes
/// active, pointed at its own cwd rather than the plain project root) drops the old
/// watcher and its background thread exits on its own once the channel
/// closes.
///
/// A recursive watch registers every directory under `root` up front (one
/// inotify watch each on Linux), which takes a noticeable while on a large
/// checkout — so it's skipped outright when `root` is already the one being
/// watched (switching between conversations on the same checkout is the
/// common case), and otherwise built on a background thread so the
/// conversation switch that called this never waits on it.
/// Points the file-tree watcher at `cwd`, except at `chats_root` (the home
/// directory a projectless chat runs in): a recursive watch of a whole home
/// folder would take one inotify watch per directory in it. There the old
/// watcher is just dropped, and the file tree refreshes when reopened.
fn watch_checkout(app: AppHandle, state: &AppState, cwd: &Path) {
    if cwd == chats_root() {
        *state.fs_watch_target.lock().unwrap() = None;
        *state.fs_watcher.lock().unwrap() = None;
        return;
    }
    start_fs_watcher(app, state, cwd);
}

fn start_fs_watcher(app: AppHandle, state: &AppState, root: &Path) {
    {
        let mut target = state.fs_watch_target.lock().unwrap();
        if target.as_deref() == Some(root) {
            return;
        }
        *target = Some(root.to_path_buf());
    }
    let root = root.to_path_buf();
    std::thread::spawn(move || {
        let state = app.state::<AppState>();
        let exclude = state.preferences.lock().unwrap().watcher_exclude.clone();
        match build_fs_watcher(app.clone(), &root, &exclude) {
            Ok(watcher) => {
                // Only install it if no newer switch has retargeted the
                // watcher while this one was being built.
                let target = state.fs_watch_target.lock().unwrap();
                if target.as_deref() == Some(root.as_path()) {
                    *state.fs_watcher.lock().unwrap() = Some(watcher);
                }
            }
            Err(e) => {
                eprintln!("fs watcher for {}: {e}", root.display());
                let mut target = state.fs_watch_target.lock().unwrap();
                if target.as_deref() == Some(root.as_path()) {
                    *target = None;
                }
            }
        }
    });
}

/// Builds the file-tree watcher afresh for the checkout it's watching, if
/// any — after Settings > Files' exclude patterns change.
pub fn restart_fs_watcher(app: AppHandle, state: &AppState) {
    let target = state.fs_watch_target.lock().unwrap().take();
    if let Some(root) = target {
        start_fs_watcher(app, state, &root);
    }
}

/// Besides the checkout itself, a task worktree's own git dir is watched
/// (non-recursively): it lives in the main repo's `.git/worktrees/<name>`,
/// outside the checkout, and its `index`/`HEAD` change on every stage,
/// commit or checkout made there. Changes there emit `git://status_changed`
/// (payload: the checkout root) instead of `fs://changed`, so the Files
/// tab's git status refreshes after git operations in a worktree too. A
/// main checkout's `.git` is inside the recursive watch already.
///
/// Events come through `notify-debouncer-full` at its defaults: 500 ms of
/// quiet per path before a batch is delivered, and only creates, removes and
/// modifications (`EventKindMask::CORE`) — reads and opens never reach us,
/// which matters because refreshing the git status runs `git status`, which
/// opens files all over the checkout and would otherwise loop. The debouncer
/// also pairs the two halves of a rename and drops the modify that follows
/// a create. Each delivered batch is classified by `WatchFilter` and becomes
/// at most one `fs://changed` and one `git://status_changed`.
///
/// It runs without a file-id cache (`NoCache`) on every platform, unlike the
/// crate's `RecommendedCache`, which on macOS and Windows walks and stats
/// every file under the root up front — `node_modules` and `target`
/// included, as it can't see `WatchFilter`'s excludes — only to stitch
/// renames back together. We only need the parent folder of each path, which
/// both halves of a rename give us anyway.
fn build_fs_watcher(app: AppHandle, root: &Path, exclude: &[String]) -> Result<FsWatcher, String> {
    let root_string = root.display().to_string();
    checkout_watcher(root, exclude, move |batch| {
        if batch.git_changed {
            let _ = app.emit("git://status_changed", &root_string);
        }
        if !batch.changed_dirs.is_empty() {
            let _ = app.emit("fs://changed", batch.changed_dirs);
        }
    })
}

/// One debounced batch of changes under a checkout, after `WatchFilter`.
#[derive(Debug, Default)]
struct WatchBatch {
    /// Folders whose listings changed, absolute.
    changed_dirs: Vec<String>,
    /// Something under the checkout's git dir changed.
    git_changed: bool,
}

/// `build_fs_watcher` without the app: calls `on_batch` for each delivered
/// batch that has anything left after filtering.
fn checkout_watcher(
    root: &Path,
    exclude: &[String],
    mut on_batch: impl FnMut(WatchBatch) + Send + 'static,
) -> Result<FsWatcher, String> {
    let filter = WatchFilter::new(root, exclude);
    let root_string = root.display().to_string();
    let mut watcher = notify_debouncer_full::new_debouncer_opt::<_, notify::RecommendedWatcher, _>(
        notify_debouncer_full::Config::default(),
        move |result: notify_debouncer_full::DebounceEventResult| {
            let events = match result {
                Ok(events) => events,
                Err(errors) => {
                    for e in errors {
                        eprintln!("fs watcher for {root_string}: {e}");
                    }
                    return;
                }
            };
            let mut changed_dirs: HashSet<String> = HashSet::new();
            let mut git_changed = false;
            for change in events
                .into_iter()
                .flat_map(|e| e.event.paths)
                .filter_map(|p| filter.classify(p))
            {
                match change {
                    WatchedChange::Git => git_changed = true,
                    WatchedChange::Listing(dir) => {
                        changed_dirs.insert(dir.display().to_string());
                    }
                }
            }
            if git_changed || !changed_dirs.is_empty() {
                on_batch(WatchBatch {
                    changed_dirs: changed_dirs.into_iter().collect(),
                    git_changed,
                });
            }
        },
        notify_debouncer_full::NoCache,
    )
    .map_err(|e| e.to_string())?;
    watcher
        .watch(root, RecursiveMode::Recursive)
        .map_err(|e| e.to_string())?;
    if let Some(dir) = crate::git::absolute_git_dir(root).filter(|dir| !dir.starts_with(root)) {
        if let Err(e) = watcher.watch(&dir, RecursiveMode::NonRecursive) {
            eprintln!("fs watcher for {}: {e}", dir.display());
        }
    }
    Ok(watcher)
}

/// What one changed path means to the frontend: a directory listing that
/// changed (`fs://changed`), or the checkout's git state (`git://status_changed`).
#[derive(Debug, PartialEq)]
enum WatchedChange {
    Listing(PathBuf),
    Git,
}

/// The patterns of Settings > Files' "Excluded from watching"
/// (`Preferences::watcher_exclude`) as one matcher, VS Code's
/// `files.watcherExclude` semantics: a glob matched against the path
/// relative to the watched folder, or against the absolute path; `*` stays
/// within one folder, `**` spans any. A pattern that isn't a valid glob is
/// skipped (`set_preferences` refuses to save one).
pub fn exclude_matcher(patterns: &[String]) -> globset::GlobSet {
    let mut builder = globset::GlobSetBuilder::new();
    for pattern in patterns {
        match exclude_glob(pattern) {
            Ok(glob) => {
                builder.add(glob);
            }
            Err(e) => eprintln!("watcher exclude {pattern:?}: {e}"),
        }
    }
    builder
        .build()
        .unwrap_or_else(|_| globset::GlobSet::empty())
}

pub fn exclude_glob(pattern: &str) -> Result<globset::Glob, String> {
    globset::GlobBuilder::new(pattern)
        .literal_separator(true)
        .build()
        .map_err(|e| e.to_string())
}

/// Decides which of a debounced batch's changed paths matter to the
/// frontend, and how — see `classify`.
struct WatchFilter {
    root: PathBuf,
    /// A linked worktree's git dir, outside the checkout (see `build_fs_watcher`).
    external_git_dir: Option<PathBuf>,
    exclude: globset::GlobSet,
    gitignore: ignore::gitignore::Gitignore,
}

impl WatchFilter {
    fn new(root: &Path, exclude: &[String]) -> Self {
        let mut builder = ignore::gitignore::GitignoreBuilder::new(root);
        // Only the checkout's top-level rules (plus the repo's own excludes),
        // without walking the tree for nested `.gitignore`s. A missing file
        // is not an error here.
        let _ = builder.add(root.join(".gitignore"));
        let _ = builder.add(root.join(".git/info/exclude"));
        WatchFilter {
            root: root.to_path_buf(),
            external_git_dir: crate::git::absolute_git_dir(root)
                .filter(|dir| !dir.starts_with(root)),
            exclude: exclude_matcher(exclude),
            gitignore: builder
                .build()
                .unwrap_or_else(|_| ignore::gitignore::Gitignore::empty()),
        }
    }

    /// A path in a linked worktree's git dir is a git change. Inside the
    /// checkout, a path matching an exclude pattern is dropped; one under a
    /// `.git` is a git change (the git status refreshes, throttled, rather
    /// than the tree); any other path is a change to its parent's listing,
    /// unless that parent is gitignored.
    fn classify(&self, path: PathBuf) -> Option<WatchedChange> {
        if self
            .external_git_dir
            .as_deref()
            .is_some_and(|dir| path.starts_with(dir))
        {
            return Some(WatchedChange::Git);
        }
        let rel = path.strip_prefix(&self.root).ok()?;
        if self.exclude.is_match(rel) || self.exclude.is_match(&path) {
            return None;
        }
        if rel.iter().any(|p| p == ".git") {
            return Some(WatchedChange::Git);
        }
        let parent_rel = rel.parent()?;
        if !parent_rel.as_os_str().is_empty()
            && self
                .gitignore
                .matched_path_or_any_parents(parent_rel, true)
                .is_ignore()
        {
            return None;
        }
        path.parent()
            .map(|dir| WatchedChange::Listing(dir.to_path_buf()))
    }
}

#[tauri::command]
pub fn get_project_root(state: State<AppState>) -> Option<String> {
    state
        .project_root
        .lock()
        .unwrap()
        .as_ref()
        .map(|p| p.display().to_string())
}

/// Takes the checkout path directly rather than a session id — like
/// Actions (see `actions.rs`'s module doc), the file tree is scoped to the
/// checkout itself, not to any particular conversation pinned to it, and
/// the frontend's `useQuery` cache key is (and must be) this same path.
#[tauri::command]
pub async fn list_dir(
    checkout_path: String,
    path: Option<String>,
) -> Result<Vec<DirEntryInfo>, String> {
    blocking(move || list_dir_blocking(checkout_path, path)).await
}

fn list_dir_blocking(
    checkout_path: String,
    path: Option<String>,
) -> Result<Vec<DirEntryInfo>, String> {
    let root = PathBuf::from(checkout_path);
    let target = match path {
        Some(p) => resolve_within_root(&root, &p)?,
        None => root.clone(),
    };

    let mut entries = vec![];
    for entry in std::fs::read_dir(&target).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name().to_string_lossy().to_string();
        if IGNORED_NAMES.contains(&name.as_str()) {
            continue;
        }
        let entry_path = entry.path();
        let is_dir = entry_path.is_dir();
        entries.push(DirEntryInfo {
            name,
            can_open: is_dir || can_view_file(&entry_path),
            path: entry_path.display().to_string(),
            is_dir,
        });
    }
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then(a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(entries)
}

/// Most results `search_files` returns — the Files tab shows them as one
/// flat list, so past this the query is too broad to be useful anyway.
const MAX_FILE_SEARCH_RESULTS: usize = 200;

/// Files (not directories) under `checkout_path` whose checkout-relative path
/// contains every whitespace-separated word of `query`, case-insensitively.
/// Walks with `ignore::WalkBuilder`, so `.gitignore`d files are skipped like
/// the agent's own `grep` tool skips them, plus the same `IGNORED_NAMES` as
/// `list_dir`. Backs the Files tab's search box; scoped to the checkout
/// path like `list_dir`.
#[tauri::command]
pub async fn search_files(
    checkout_path: String,
    query: String,
) -> Result<Vec<DirEntryInfo>, String> {
    blocking(move || search_files_blocking(checkout_path, query)).await
}

pub fn search_files_blocking(
    checkout_path: String,
    query: String,
) -> Result<Vec<DirEntryInfo>, String> {
    let root = PathBuf::from(&checkout_path);
    let words: Vec<String> = query.split_whitespace().map(str::to_lowercase).collect();
    if words.is_empty() {
        return Ok(vec![]);
    }
    let mut results = vec![];
    let walker = ignore::WalkBuilder::new(&root)
        .hidden(false)
        .filter_entry(|e| !IGNORED_NAMES.contains(&e.file_name().to_string_lossy().as_ref()))
        .build();
    for entry in walker.flatten() {
        if !entry.file_type().is_some_and(|t| t.is_file()) {
            continue;
        }
        let rel = entry
            .path()
            .strip_prefix(&root)
            .unwrap_or(entry.path())
            .to_string_lossy()
            .to_lowercase();
        if !words.iter().all(|w| rel.contains(w.as_str())) {
            continue;
        }
        results.push(DirEntryInfo {
            name: entry.file_name().to_string_lossy().to_string(),
            path: entry.path().display().to_string(),
            is_dir: false,
            can_open: can_view_file(entry.path()),
        });
        if results.len() >= MAX_FILE_SEARCH_RESULTS {
            break;
        }
    }
    results.sort_by_key(|a| a.path.to_lowercase());
    Ok(results)
}

#[tauri::command]
pub async fn read_file_text(
    app: AppHandle,
    session_id: Option<String>,
    path: String,
) -> Result<String, String> {
    off_main(&app, move |_, state| {
        let root = get_session_or_view_root(state, session_id.as_deref())?;
        let resolved = resolve_within_root(&root, &path)?;
        let bytes = std::fs::read(resolved).map_err(|e| e.to_string())?;
        text_or_binary(bytes)
    })
    .await
}

/// `read_file_text`'s error for a file that isn't text, which the editor
/// shows as a "Binary file" state rather than garbage (`lib/fileKinds.ts`
/// matches it).
pub const BINARY_FILE_ERROR: &str = "binary file";

/// The file as text, or `BINARY_FILE_ERROR` when it isn't: not UTF-8, or a
/// NUL byte in its first 8 KB (git's own test, which catches the binaries
/// that happen to decode).
fn text_or_binary(bytes: Vec<u8>) -> Result<String, String> {
    if bytes.iter().take(8000).any(|&b| b == 0) {
        return Err(BINARY_FILE_ERROR.into());
    }
    String::from_utf8(bytes).map_err(|_| BINARY_FILE_ERROR.into())
}

/// Files the side panel shows in a viewer rather than as text — the same
/// list as the frontend's `lib/fileKinds.ts` (`MEDIA_TYPES`, plus SVG, which
/// is text with an image Preview). Keep the two in step.
pub const VIEWABLE_MEDIA_EXTENSIONS: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "ico", "pdf", "svg",
];

/// Whether the side panel can show this file: an image or PDF by its
/// extension, otherwise text by a look at its first 8 KB (no NUL byte,
/// valid UTF-8 up to a character cut off at the end) — the same test as
/// `text_or_binary`, without reading a whole large file. An unreadable file
/// can't be shown either.
pub fn can_view_file(path: &Path) -> bool {
    use std::io::Read;
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase);
    if ext.is_some_and(|e| VIEWABLE_MEDIA_EXTENSIONS.contains(&e.as_str())) {
        return true;
    }
    let Ok(file) = std::fs::File::open(path) else {
        return false;
    };
    let mut head = Vec::with_capacity(8000);
    if file.take(8000).read_to_end(&mut head).is_err() {
        return false;
    }
    looks_like_text(&head)
}

fn looks_like_text(head: &[u8]) -> bool {
    if head.contains(&0) {
        return false;
    }
    match std::str::from_utf8(head) {
        Ok(_) => true,
        // Only a multi-byte character split by the 8 KB cut.
        Err(e) => e.error_len().is_none(),
    }
}

/// A file's raw bytes, for the side panel's image and PDF viewers. The same
/// checkout confinement as `read_file_text`; sent as a raw IPC body rather
/// than a JSON number array.
#[tauri::command]
pub async fn read_file_bytes(
    app: AppHandle,
    session_id: Option<String>,
    path: String,
) -> Result<tauri::ipc::Response, String> {
    off_main(&app, move |_, state| {
        let root = get_session_or_view_root(state, session_id.as_deref())?;
        let resolved = resolve_within_root(&root, &path)?;
        std::fs::read(resolved)
            .map(tauri::ipc::Response::new)
            .map_err(|e| e.to_string())
    })
    .await
}

/// Opens a checkout file in the OS's default app for its type — the side
/// panel's fallback for a PDF or binary file it can't show well.
#[tauri::command]
pub async fn open_file_externally(
    app: AppHandle,
    session_id: Option<String>,
    path: String,
) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let resolved = off_main(&app, move |_, state| {
        let root = get_session_or_view_root(state, session_id.as_deref())?;
        resolve_within_root(&root, &path)
    })
    .await?;
    app.opener()
        .open_path(resolved.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn write_file_text(
    app: AppHandle,
    session_id: Option<String>,
    path: String,
    contents: String,
) -> Result<(), String> {
    off_main(&app, move |_, state| {
        let root = get_session_or_view_root(state, session_id.as_deref())?;
        let resolved = resolve_within_root(&root, &path)?;
        std::fs::write(resolved, contents).map_err(|e| e.to_string())
    })
    .await
}

/// Writes `contents` to a path the user picked in a native Save dialog (an
/// HTML preview's "Save as file") — unlike `write_file_text`, not confined
/// to the checkout, since the user chose where it goes.
#[tauri::command]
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
#[tauri::command]
pub async fn open_in_ide(command: String, path: String) -> Result<(), String> {
    let mut parts = shlex::split(&command)
        .ok_or_else(|| "IDE command has unbalanced quotes".to_string())?
        .into_iter();
    let program = parts
        .next()
        .ok_or_else(|| "no IDE command configured".to_string())?;
    let mut child = std::process::Command::new(&program)
        .args(parts)
        .arg(&path)
        .current_dir(&path)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .map_err(|e| format!("failed to run `{program}`: {e}"))?;

    tauri::async_runtime::spawn_blocking(move || {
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

/// The new-thread screen's "starts with" row for the checkout a fresh
/// thread would run in (primary or a worktree) — see
/// `context::starting_context`. `None` for a projectless new thread.
#[tauri::command]
pub async fn get_starting_context(
    checkout_path: Option<String>,
) -> Result<crate::context::StartingContext, String> {
    blocking(move || {
        Ok(crate::context::starting_context(
            checkout_path.as_deref().map(Path::new),
        ))
    })
    .await
}

/// Whether `session_id` belongs to a project — false for a projectless chat
/// and its sub-agents and side chats (see `ChatKind::Projectless`).
pub fn session_has_project(state: &AppState, session_id: &str) -> bool {
    get_conversation_root(state, session_id)
        .is_ok_and(|root| !root.project_root.as_os_str().is_empty())
}

#[cfg(test)]
mod tests {
    use super::{checkout_watcher, WatchBatch, WatchFilter, WatchedChange};

    /// A chat reached from Rust before the frontend opened it runs in its
    /// own saved project, not in the project that happens to be open.
    #[test]
    fn unopened_chat_uses_its_saved_project_not_the_open_one() {
        let state = crate::chat::tests::test_state();
        let base = std::env::temp_dir().join(format!("ai-leash-root-{}", uuid::Uuid::new_v4()));
        let (open, saved) = (base.join("open"), base.join("saved"));
        std::fs::create_dir_all(&open).unwrap();
        std::fs::create_dir_all(&saved).unwrap();
        *state.project_root.lock().unwrap() = Some(open.clone());
        let message = crate::chat::ChatMessage {
            role: "user".into(),
            content: "hi".into(),
            tool_calls: None,
            attachments: Vec::new(),
        };
        crate::db::save_message(&state.db, "chat", &saved.display().to_string(), &message);
        crate::db::save_message(&state.db, "loose", "", &message);

        let root = super::get_conversation_root(&state, "chat").unwrap();
        assert_eq!((root.cwd, root.project_root), (saved.clone(), saved));
        let loose = super::get_conversation_root(&state, "loose").unwrap();
        assert_eq!(loose.cwd, super::chats_root());
        // No row yet: the open project.
        assert_eq!(
            super::get_conversation_root(&state, "new").unwrap().cwd,
            open
        );
        std::fs::remove_dir_all(base).unwrap();
    }
    use crate::preferences::Preferences;
    use std::path::PathBuf;

    #[test]
    fn can_view_file_takes_text_and_media_only() {
        use super::{can_view_file, looks_like_text};
        let dir = std::env::temp_dir().join(format!("ai-leash-view-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("a.rs"), "fn main() {}\n").unwrap();
        std::fs::write(dir.join("shot.PNG"), [0x89, b'P', b'N', b'G', 0]).unwrap();
        std::fs::write(dir.join("app.bin"), [0x7f, b'E', b'L', b'F', 0, 1]).unwrap();
        std::fs::write(dir.join("latin1.txt"), [b'c', b'a', b'f', 0xe9, b'!']).unwrap();
        assert!(can_view_file(&dir.join("a.rs")));
        assert!(can_view_file(&dir.join("shot.PNG")));
        assert!(!can_view_file(&dir.join("app.bin")));
        assert!(!can_view_file(&dir.join("latin1.txt")));
        assert!(!can_view_file(&dir.join("missing.txt")));
        // A character cut in half by the 8 KB limit is still text.
        assert!(looks_like_text(&"é".as_bytes()[..1]));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn text_or_binary_tells_text_from_binary() {
        use super::{text_or_binary, BINARY_FILE_ERROR};
        assert_eq!(
            text_or_binary(b"fn main() {}\n".to_vec()).unwrap(),
            "fn main() {}\n"
        );
        assert_eq!(
            text_or_binary("héllo".as_bytes().to_vec()).unwrap(),
            "héllo"
        );
        assert_eq!(text_or_binary(Vec::new()).unwrap(), "");
        // A PNG's signature: not UTF-8.
        assert_eq!(
            text_or_binary(vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a]).unwrap_err(),
            BINARY_FILE_ERROR
        );
        // Valid UTF-8 with a NUL early on is still binary.
        assert_eq!(
            text_or_binary(b"ab\0cd".to_vec()).unwrap_err(),
            BINARY_FILE_ERROR
        );
    }

    #[test]
    fn the_watch_filter_drops_excluded_and_gitignored_paths() {
        let root = std::env::temp_dir().join(format!("ai-leash-watch-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join(".gitignore"), "build/\n").unwrap();
        let filter = WatchFilter::new(&root, &Preferences::default().watcher_exclude);
        let at = |p: &str| filter.classify(root.join(p));
        let listing = |p: &str| {
            let dir = if p.is_empty() {
                root.clone()
            } else {
                root.join(p)
            };
            Some(WatchedChange::Listing(dir))
        };

        assert_eq!(at("src/main.rs"), listing("src"));
        assert_eq!(at("README.md"), listing(""));
        // VS Code's default patterns.
        assert_eq!(at(".git/objects/ab/cdef"), None);
        assert_eq!(at("sub/.git/objects/ab/cdef"), None);
        assert_eq!(at(".hg/store/data"), None);
        // The rest of `.git` refreshes the git status.
        assert_eq!(at(".git/HEAD"), Some(WatchedChange::Git));
        assert_eq!(at(".git/index"), Some(WatchedChange::Git));
        // A gitignored folder appearing changes its parent's listing; what's
        // written inside it doesn't.
        assert_eq!(at("build"), listing(""));
        assert_eq!(at("build/out.js"), None);
        // Nothing is excluded by name alone.
        assert_eq!(at("node_modules/x/index.js"), listing("node_modules/x"));
        assert_eq!(filter.classify(PathBuf::from("/elsewhere/file")), None);

        let custom = WatchFilter::new(&root, &["**/node_modules/**".to_string()]);
        assert_eq!(custom.classify(root.join("web/node_modules/x/i.js")), None);
        assert_eq!(
            custom.classify(root.join("web/node_modules")),
            listing("web")
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    fn git(root: &std::path::Path, args: &[&str]) {
        let ok = std::process::Command::new("git")
            .args([
                "-c",
                "user.name=t",
                "-c",
                "user.email=t@t",
                "-c",
                "commit.gpgsign=false",
            ])
            .args(args)
            .current_dir(root)
            .output()
            .unwrap()
            .status
            .success();
        assert!(ok, "git {args:?}");
    }

    /// Waits for the debounced batch that satisfies `want`, skipping others.
    fn wait_for(rx: &std::sync::mpsc::Receiver<WatchBatch>, want: impl Fn(&WatchBatch) -> bool) {
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while let Some(left) = deadline.checked_duration_since(std::time::Instant::now()) {
            match rx.recv_timeout(left) {
                Ok(batch) if want(&batch) => return,
                Ok(_) => {}
                Err(_) => break,
            }
        }
        panic!("no matching batch");
    }

    /// The debounced watcher end to end, in a main checkout and in a linked
    /// worktree (whose git dir lives outside it): an edit refreshes the
    /// file's folder; staging, committing and switching branches refresh
    /// the git status.
    #[test]
    fn the_checkout_watcher_reports_edits_and_git_changes() {
        let base = std::env::temp_dir().join(format!("ai-leash-watch-{}", uuid::Uuid::new_v4()));
        let main = base.join("main");
        std::fs::create_dir_all(main.join("src")).unwrap();
        git(&main, &["init", "-q"]);
        git(&main, &["commit", "-q", "--allow-empty", "-m", "init"]);
        let wt = base.join("wt");
        git(&main, &["worktree", "add", "-q", wt.to_str().unwrap()]);
        std::fs::create_dir_all(wt.join("src")).unwrap();

        for root in [&main, &wt] {
            let root = root.canonicalize().unwrap();
            let (tx, rx) = std::sync::mpsc::channel();
            let _watcher = checkout_watcher(&root, &[], move |b| {
                let _ = tx.send(b);
            })
            .unwrap();
            let src = root.join("src").display().to_string();

            std::fs::write(root.join("src/a.txt"), "a").unwrap();
            wait_for(&rx, |b| b.changed_dirs.contains(&src));
            git(&root, &["add", "."]);
            wait_for(&rx, |b| b.git_changed);
            git(&root, &["commit", "-q", "-m", "a"]);
            wait_for(&rx, |b| b.git_changed);
            git(
                &root,
                &[
                    "checkout",
                    "-q",
                    "-b",
                    &format!("b-{}", uuid::Uuid::new_v4()),
                ],
            );
            wait_for(&rx, |b| b.git_changed);
        }
        let _ = std::fs::remove_dir_all(&base);
    }
}
