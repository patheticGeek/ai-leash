use crate::acp::AcpCommand;
use crate::backend::NativeBackend;
use crate::chat::ChatMessage;
use crate::db::Db;
use crate::mcp_bridge::McpBridgeInfo;
use crate::preferences::Preferences;
use crate::pty::PtyHandle;
use crate::run::RunRegistry;
use agent_client_protocol::v1::schema::ElicitationAction;
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};
use tokio::sync::mpsc;
use tokio::sync::oneshot;
use tokio::sync::Mutex as AsyncMutex;
use tokio::sync::Notify;

/// One open elicitation form: who asked (`session_id`) and where the user's
/// answer goes.
pub struct PendingElicitation {
    pub session_id: String,
    pub tx: oneshot::Sender<ElicitationAction>,
}

#[derive(Clone)]
pub struct AcpSession {
    pub launch_command: String,
    pub sender: mpsc::UnboundedSender<AcpCommand>,
    /// Set only while a `Prompt` is actually in flight on this connection —
    /// lets `cancel_prompt` interrupt it immediately instead of queuing a
    /// `Cancel` behind it in `sender`'s channel, which the connection
    /// (`acp/connection_v1.rs`, `connection_v2.rs`) can't drain until the in-flight prompt resolves on
    /// its own (an ACP `PromptRequest` typically spans the agent's *entire*
    /// turn, so that queued `Cancel` would arrive only once there's nothing
    /// left to cancel). `None` when idle, so a cancel signalled with nothing
    /// running stays the documented no-op. A fresh `Notify` per turn, rather
    /// than one long-lived instance, so a stray already-fired permit from a
    /// turn that just finished can't immediately fire again at the start of
    /// the next, unrelated one.
    pub current_prompt_cancel: Arc<Mutex<Option<Arc<Notify>>>>,
    /// The native provider/model this conversation's sub-agents run on (see
    /// `Backend::native`) — refreshed on every send, same
    /// as `launch_command`. Needed so a `spawn_sub_agent` call relayed
    /// through `mcp_bridge` (arriving from the ACP subprocess on its own,
    /// with no frontend command to carry it) has something to run on.
    pub native: NativeBackend,
    /// Identifies this connection among every one the app has opened, so
    /// the frontend can tell a fresh connection (which needs the remembered
    /// model/effort choice applied again) from the same one re-reported.
    pub connection: u64,
    /// The agent has answered `session/new` (or `session/load` on ACP v1,
    /// `session/resume` on v2) and its options
    /// below are what it offers; `false` while it's still starting up.
    pub ready: bool,
    /// What this connection offers: its model, effort and mode config options
    /// and its slash commands, each `None` if the agent doesn't advertise one.
    /// Published as a whole on `acp://session-options` whenever any of them
    /// changes and readable any time via `get_acp_session_options` — see
    /// `process::publish_session_options`.
    pub model_options: Option<serde_json::Value>,
    pub effort_options: Option<serde_json::Value>,
    pub mode_options: Option<serde_json::Value>,
    pub available_commands: Option<serde_json::Value>,
    /// It advertised `promptCapabilities.image` — attached images can go as
    /// `image` blocks (`acp::attachments`); published as `images`.
    pub images: bool,
}

/// One enabled ACP backend from the registry (id/label/launch command) plus
/// whatever model/effort options have been discovered for it. Rebuilt by
/// `acp::sync_catalog_with_registry` whenever the registry changes (a new or
/// re-pointed agent is discovered then), and re-discovered once per launch
/// by `acp::refresh_acp_catalog_in_background`. Persisted to disk
/// (`acp::acp_catalog_path`) so it survives a restart and is loaded back
/// into this field synchronously in `lib.rs`'s `.setup()` hook, before the
/// frontend has even booted — this cache is what lets backend tool calls
/// (`list_agent_options`, `spawn_sub_agent`'s `agent` argument) look up an
/// ACP agent by name and its selectable models/effort levels without paying
/// for a fresh discovery connection on every call.
#[derive(Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AcpAgentCatalogEntry {
    pub id: String,
    pub label: String,
    pub launch_command: String,
    pub model_options: Option<serde_json::Value>,
    pub effort_options: Option<serde_json::Value>,
    /// Absent from a catalog cached before modes were discovered.
    #[serde(default)]
    pub mode_options: Option<serde_json::Value>,
    /// True while Rust is asking the agent for its options, so the UI can
    /// show a loading state instead of an empty list. Never persisted as true.
    #[serde(default)]
    pub discovering: bool,
}

/// A conversation's own effective checkout — set via
/// `commands::set_conversation_root` when its first message is sent (with
/// whichever checkout the new thread had picked) and whenever it's reopened. `cwd` is
/// what the agent's tools/shell/ACP subprocess actually run in; `project_root`
/// stays the primary repo root regardless, so a worktree conversation is
/// still grouped under the same project rather than fragmenting into its own
/// entry in `projects`/`recentProjects`.
#[derive(Clone)]
pub struct ConversationRoot {
    pub project_root: PathBuf,
    pub cwd: PathBuf,
}

impl ConversationRoot {
    /// A conversation's checkout from its saved row: its worktree when that
    /// still exists, else `project_root` — or, for a projectless chat (an
    /// empty root), an empty `project_root` and `commands::chats_root` as
    /// its cwd.
    pub fn for_row(project_root: &str, worktree_path: Option<&str>) -> Self {
        if project_root.is_empty() {
            return ConversationRoot {
                project_root: PathBuf::new(),
                cwd: crate::commands::chats_root(),
            };
        }
        let project_root = PathBuf::from(project_root);
        let cwd = worktree_path
            .map(PathBuf::from)
            .filter(|p| p.is_dir())
            .unwrap_or_else(|| project_root.clone());
        ConversationRoot { project_root, cwd }
    }
}

/// The Files tab's checkout watcher — see `commands::build_fs_watcher`
/// (why it runs without a file-id cache).
pub type FsWatcher =
    notify_debouncer_full::Debouncer<notify::RecommendedWatcher, notify_debouncer_full::NoCache>;

/// A `HEAD` watcher for one checkout's git dir — see `git::watch_git_branch`.
pub type GitWatcher = notify_debouncer_full::Debouncer<
    notify::RecommendedWatcher,
    notify_debouncer_full::RecommendedCache,
>;

#[derive(Default)]
pub struct AppState {
    pub project_root: Mutex<Option<PathBuf>>,
    /// Per-conversation working directory, keyed by top-level session_id —
    /// see `commands::get_conversation_root`/`set_conversation_root`. Absent
    /// for a session that never called `set_conversation_root` (any
    /// conversation from before this feature existed, until it's reopened),
    /// in which case callers fall back to the single global `project_root`
    /// above, same as before this map existed.
    pub conversation_roots: Mutex<HashMap<String, ConversationRoot>>,
    /// Running sub-agent id → the top-level conversation that spawned it.
    /// Registered when `spawn_sub_agent` starts one and dropped when it
    /// finishes (see `commands::SubAgentLink`); sub-agents never outlive the
    /// process, so unlike `conversations.owner_conversation_id` (the
    /// persisted record, used for listing/cleanup) this never needs to
    /// survive a restart. It's how a sub-agent id is turned back into its
    /// parent — ids themselves are opaque and never parsed.
    pub sub_agent_parents: Mutex<HashMap<String, String>>,
    /// Each sub-agent spawned in this run → what it runs on (and the backend
    /// of the parent its results go to), so `message_sub_agent` can continue
    /// it with the same agent and model. In memory only: after a restart a
    /// sub-agent's transcript is still readable, but it can't be continued.
    pub sub_agent_backends: Mutex<HashMap<String, crate::tools::sub_agent_tools::SubAgentRuntime>>,
    /// Each sub-agent's turn in flight and the background-command exit
    /// notices waiting for it to end (`sub_agent_tools::notify_sub_agent`),
    /// so a notice wakes an idle sub-agent but never starts a second turn
    /// beside a running one.
    pub sub_agent_turns: Mutex<HashMap<String, crate::tools::sub_agent_tools::SubAgentTurn>>,
    /// Window focus, the chats on screen and recent notifications — see
    /// `notifications.rs`.
    pub notifications: crate::notifications::NotificationState,
    pub ptys: Mutex<HashMap<String, PtyHandle>>,
    /// Interactive terminal tabs' scrollback and status — see `terminals.rs`.
    pub terminals: crate::terminals::LiveTerminals,
    pub chat_sessions: Mutex<HashMap<String, Vec<ChatMessage>>>,
    pub pending_permissions:
        Mutex<HashMap<String, oneshot::Sender<crate::tools::PermissionAnswer>>>,
    /// Open ACP `elicitation/create` forms, keyed by request id — see
    /// `acp::elicitation`. Carries the owning session so a cancelled turn or
    /// a closed connection can dismiss just its own forms.
    pub pending_elicitations: Mutex<HashMap<String, PendingElicitation>>,
    pub cancellations: Mutex<HashMap<String, Arc<AtomicBool>>>,
    /// Sessions with a turn in flight right now, either backend — kept by
    /// `chat::set_generating`, the one place `chat://generating` is sent.
    pub generating: Mutex<HashSet<String>>,
    /// Sessions whose live connection is dropped when their turn in flight
    /// ends, so the next turn reconnects — see `chat::reconnect_after_turn`.
    pub reconnect_after_turn: Mutex<HashSet<String>>,
    /// Board messages waiting to be delivered — see `board::messaging`.
    pub mailroom: crate::board::messaging::Mailroom,
    /// Which queued message is on its way, and which conversations were
    /// stopped — see `chat::queue`.
    pub message_queue: crate::chat::queue::QueueGate,
    /// Directories each session's agent has touched via its tools (read_file,
    /// edit_file, write_file, list_dir, grep), used to scope AGENTS.md/skills
    /// discovery to subfolders the agent is actually working in.
    pub touched_dirs: Mutex<HashMap<String, HashSet<PathBuf>>>,
    /// Each conversation's latest context usage, in memory only (gone on
    /// restart) — see `chat::usage`.
    pub context_usage: Mutex<HashMap<String, crate::chat::usage::ContextUsage>>,
    /// One async lock per session, held for the duration of any turn (user-
    /// initiated or a background subtask's autonomous resume) so the two can
    /// never run concurrently and interleave writes to the same history.
    pub session_locks: Mutex<HashMap<String, Arc<AsyncMutex<()>>>>,
    /// The active filesystem watcher for the current project root, if any.
    /// Replacing it (opening a different folder) drops the old one, which
    /// stops it automatically.
    pub fs_watcher: Mutex<Option<FsWatcher>>,
    /// The checkout `fs_watcher` is (or is about to be) watching — set
    /// synchronously by `commands::start_fs_watcher` before the watcher
    /// itself is built on a background thread, so a switch back to the same
    /// checkout is a no-op and a slow build for an abandoned switch can tell
    /// it lost and discard itself.
    pub fs_watch_target: Mutex<Option<PathBuf>>,
    /// The checkout currently shown — the open conversation's cwd, or the
    /// one a still-unsent new thread is set to (which has no session id
    /// yet). Set by `commands::set_view_root`/`set_conversation_root`; what
    /// session-less file and terminal commands resolve against (see
    /// `commands::get_view_root`).
    pub view_root: Mutex<Option<PathBuf>>,
    /// One `HEAD`-file watcher per worktree path currently being observed by
    /// a `BranchBar` — see `git::watch_git_branch`. Unlike `fs_watcher`,
    /// several of these can be live at once (one per open conversation's
    /// worktree), so this is a map rather than a single slot.
    pub git_watchers: Mutex<HashMap<PathBuf, GitWatcher>>,
    /// SQLite-backed conversation history — see `db.rs`.
    pub db: Db,
    /// One entry per session_id (a project's path) that currently has a live
    /// external ACP agent subprocess — the launch command it was started
    /// with (so a later call for the same session_id but a *different*
    /// agent, since agent choice is per-conversation, knows to replace it
    /// instead of silently reusing the old agent's process) and the channel
    /// used to send it prompts/cancellations. See `acp.rs::ensure_acp_session`.
    pub acp_sessions: Mutex<HashMap<String, AcpSession>>,
    /// One pending auto-resume timer per conversation with an armed Claude
    /// session-limit resume — see `acp::rate_limit`.
    pub rate_limit_timers: Mutex<HashMap<String, tauri::async_runtime::JoinHandle<()>>>,
    /// Settings > Preferences — see `preferences.rs`.
    pub preferences: Mutex<Preferences>,
    /// See `AcpAgentCatalogEntry`'s doc comment.
    pub acp_agent_catalog: Mutex<Vec<AcpAgentCatalogEntry>>,
    /// Guards `acp::refresh_acp_catalog_in_background` so it only ever runs
    /// once per process — claimed via `swap(true, ...)` the first time
    /// `commands::set_project_root` is called (the earliest point a project
    /// root, and therefore a valid ACP discovery target, exists). A later
    /// project switch shouldn't re-trigger it: an agent's models are a
    /// property of its binary, not of whichever project happens to be open.
    pub acp_catalog_refresh_started: AtomicBool,
    /// Loopback bridge external ACP agent subprocesses relay a handful of
    /// tool calls through — see `mcp_bridge`. Bound once at startup
    /// (`lib.rs`'s `.setup()` hook); `None` only in the brief window before
    /// that finishes.
    pub mcp_bridge: Mutex<Option<McpBridgeInfo>>,
    /// Every configured backend and the default — see `backend::registry`.
    pub backends: Mutex<crate::backend::registry::Registry>,
    /// Why the keychain last refused an API key, if it did — the key is then
    /// in `backends.json` instead. Shown in Settings.
    pub key_storage_error: Mutex<Option<String>>,
    /// Each session's permission level (`tools::permissions::PermissionLevel`;
    /// missing is Ask first), which `request_permission` checks before
    /// prompting. Set by the `set_permission_mode` command from the level
    /// picker next to the model picker (`ChatToolbar.tsx`), by a task chat's
    /// start, and for a sub-agent by `spawn_sub_agent`, mapped from its
    /// parent's level.
    pub permission_levels: Mutex<HashMap<String, crate::tools::PermissionLevel>>,
    /// Latest run per Action, keyed by (checkout, action id) — see
    /// `run.rs`, and `actions.rs::run_key` on why the checkout is part of
    /// the key. Kept after a run ends so its outcome and output stay
    /// readable. Action *definitions* live in `.ai-leash/actions.json`.
    pub runs: RunRegistry,
    /// Agents' background terminals — see `bg_terminals.rs`.
    pub bg_terminals: crate::bg_terminals::BgTerminals,
}

/// Runs `f` on the async runtime's blocking pool, with the app's state.
/// Sync `#[tauri::command]`s run on the main (UI) thread, so one that does
/// IO, runs git or waits on the `Db` lock freezes the window meanwhile; an
/// `async` command that hands its work to this doesn't.
pub async fn off_main<T, F>(app: &tauri::AppHandle, f: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce(&tauri::AppHandle, &AppState) -> Result<T, String> + Send + 'static,
{
    use tauri::Manager;
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        f(&app, &state)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// `off_main` for work that needs no app state (plain file or git calls).
pub async fn blocking<T, F>(f: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, String> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
}
