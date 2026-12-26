import type {
  ActionSummary,
  Attachment,
  BackendConfig,
  BackendRegistry,
  BgTerminalSummary,
  Board,
  BoardSummary,
  BrowserBounds,
  BrowserHistoryAction,
  BrowserState,
  DetectedAgentCli,
  DirEntryInfo,
  Epic,
  EpicPatch,
  FinishTaskOutcome,
  FontFamilyInfo,
  GitBranch,
  GitDiff,
  GitDiffSource,
  GitStatus,
  GitWorktree,
  NewEpic,
  NewTask,
  OwnerUsage,
  Preferences,
  PreferencesSnapshot,
  PtySpawned,
  QuotaSnapshot,
  RemoteStatus,
  RunSnapshot,
  SendToPhones,
  SpendRow,
  StartTaskOptions,
  Task,
  TaskPatch,
  TaskStatus,
  UpdateInfo,
} from "@ai-leash/core/types";
import { invoke } from "@tauri-apps/api/core";

export const api = {
  listGitBranches: (rootPath: string) =>
    invoke<GitBranch[]>("list_git_branches", { rootPath }),
  listGitWorktrees: (rootPath: string) =>
    invoke<GitWorktree[]>("list_git_worktrees", { rootPath }),
  getCurrentGitBranch: (rootPath: string) =>
    invoke<string | null>("get_current_git_branch", { rootPath }),
  // `baseBranch: null` attaches the worktree to an existing branch;
  // non-null creates `branch` fresh off `baseBranch` instead.
  createGitWorktree: (
    rootPath: string,
    branch: string,
    baseBranch: string | null,
  ) => invoke<string>("create_git_worktree", { rootPath, branch, baseBranch }),
  // `force: true` retries past "uncommitted changes" the plain form refuses.
  deleteGitWorktree: (rootPath: string, worktreePath: string, force: boolean) =>
    invoke<void>("delete_git_worktree", { rootPath, worktreePath, force }),
  // `force: true` retries past "not fully merged" the plain form refuses.
  deleteGitBranch: (rootPath: string, branch: string, force: boolean) =>
    invoke<void>("delete_git_branch", { rootPath, branch, force }),
  // Switches what's checked out at `worktreePath` — an existing `branch`
  // (`baseBranch: null`), or `branch` created fresh off `baseBranch`. Safe
  // at any point in a thread's life, not just before its first
  // message — see `git.rs`'s doc comment.
  checkoutGitBranch: (
    worktreePath: string,
    branch: string,
    baseBranch: string | null,
  ) =>
    invoke<void>("checkout_git_branch", { worktreePath, branch, baseBranch }),
  // Starts watching `rootPath`'s current branch live — pair with a
  // `listen("git://branch_changed", ...)` subscription filtering on this
  // same path. A no-op if already watching it.
  watchGitBranch: (rootPath: string) =>
    invoke<void>("watch_git_branch", { rootPath }),
  // Scoped to the checkout path itself, not a thread id — see
  // `commands.rs`'s `list_dir` doc comment.
  listDir: (checkoutPath: string, path?: string) =>
    invoke<DirEntryInfo[]>("list_dir", { checkoutPath, path }),
  openCheckoutFolder: (checkoutPath: string) =>
    invoke<void>("open_checkout_folder", { checkoutPath }),
  revealCheckoutEntry: (checkoutPath: string, path: string) =>
    invoke<void>("reveal_checkout_entry", { checkoutPath, path }),
  // The Files tab's edits (`fs_ops.rs`), each scoped to the checkout and
  // resolving to the new path. A name clash rejects with a message starting
  // `FS_EXISTS_ERROR`.
  createFile: (checkoutPath: string, parent: string, name: string) =>
    invoke<string>("create_file", { checkoutPath, parent, name }),
  createDir: (checkoutPath: string, parent: string, name: string) =>
    invoke<string>("create_dir", { checkoutPath, parent, name }),
  renamePath: (
    checkoutPath: string,
    path: string,
    newName: string,
    replace = false,
  ) => invoke<string>("rename_path", { checkoutPath, path, newName, replace }),
  // `replace`: on a clash, trash what's there and take its place.
  movePath: (
    checkoutPath: string,
    path: string,
    destDir: string,
    replace = false,
  ) => invoke<string>("move_path", { checkoutPath, path, destDir, replace }),
  // To the OS trash.
  deletePaths: (checkoutPath: string, paths: string[]) =>
    invoke<void>("delete_paths", { checkoutPath, paths }),
  // Files whose checkout-relative path holds every word of `query` —
  // gitignore-aware, capped (see `commands.rs`'s `search_files`).
  searchFiles: (checkoutPath: string, query: string) =>
    invoke<DirEntryInfo[]>("search_files", { checkoutPath, query }),
  // One `git status` of the checkout, absolute paths (`git_status.rs`);
  // `null` outside a git repo.
  gitStatus: (checkoutPath: string) =>
    invoke<GitStatus | null>("git_status", { checkoutPath }),
  // The Diff tab's per-file diff (`git_diff.rs`); `null` outside a repo.
  gitDiff: (checkoutPath: string, source: GitDiffSource) =>
    invoke<GitDiff | null>("git_diff", { checkoutPath, source }),
  // The composer's `@` picker: files and folders fuzzy-matching `query`,
  // best first, paths relative to the checkout.
  // `threadId` null: the checkout currently shown (a new thread's).
  readFileText: (threadId: string | null, path: string) =>
    invoke<string>("read_file_text", { threadId, path }),
  // An address for an `.html` file and what it links to
  // (`crates/core/src/project_pages.rs`).
  openProjectPage: (threadId: string | null, path: string) =>
    invoke<{ origin: string; path: string }>("open_project_page", {
      threadId,
      path,
    }),
  // The full path of the file behind an address on such a page.
  findProjectPageFile: (origin: string, path: string) =>
    invoke<string>("find_project_page_file", { origin, path }),
  // An image's or PDF's bytes (`MediaFileTab`), confined like the text read.
  readFileBytes: (threadId: string | null, path: string) =>
    invoke<ArrayBuffer>("read_file_bytes", { threadId, path }),
  // Hands a checkout file to the OS's default app for its type.
  openFileExternally: (threadId: string | null, path: string) =>
    invoke<void>("open_file_externally", { threadId, path }),
  writeFileText: (threadId: string | null, path: string, contents: string) =>
    invoke<void>("write_file_text", { threadId, path, contents }),
  // Anywhere on disk — only for a path the user picked in a Save dialog.
  saveTextFileAs: (path: string, contents: string) =>
    invoke<void>("save_text_file_as", { path, contents }),
  openInIde: (command: string, path: string) =>
    invoke<void>("open_in_ide", { command, path }),
  listSystemFonts: () => invoke<FontFamilyInfo[]>("list_system_fonts"),
  checkForUpdate: () => invoke<UpdateInfo | null>("check_for_update"),
  getPreferences: () => invoke<PreferencesSnapshot>("get_preferences"),
  setPreferences: (patch: Partial<Preferences>) =>
    invoke<Preferences>("set_preferences", { patch }),
  // The threads on screen, so the backend doesn't notify about them.
  setVisibleThreads: (ids: string[]) =>
    invoke<void>("set_visible_threads", { ids }),
  detectAgentClis: () => invoke<DetectedAgentCli[]>("detect_agent_clis"),
  // Checks again whether each built-in agent's CLI and Node.js are installed.
  refreshBuiltinAgents: () => invoke<BackendRegistry>("refresh_builtin_agents"),
  // Opens in whichever checkout `threadId`'s thread is pinned to
  // (primary or worktree), or with none (a new thread) the checkout
  // currently shown — see `pty.rs`'s doc comment.
  // `terminalId` (the tab's id) keeps its output across app restarts; a
  // tab that had saved output gets it back in `restored` (see
  // `terminals.rs`).
  terminalSpawn: (
    threadId: string | null,
    cols: number,
    rows: number,
    terminalId?: string,
  ) =>
    invoke<PtySpawned>("terminal_spawn", { threadId, cols, rows, terminalId }),
  terminalSaveOutput: (terminalId: string, output: string) =>
    invoke<void>("terminal_save_output", { terminalId, output }),
  terminalSetTitle: (terminalId: string, title: string) =>
    invoke<void>("terminal_set_title", { terminalId, title }),
  terminalClose: (terminalId: string) =>
    invoke<void>("terminal_close", { terminalId }),
  terminalPrune: (keep: string[]) => invoke<void>("terminal_prune", { keep }),
  terminalWrite: (id: string, data: string) =>
    invoke<void>("terminal_write", { id, data }),
  terminalResize: (id: string, cols: number, rows: number) =>
    invoke<void>("terminal_resize", { id, cols, rows }),
  terminalKill: (id: string) => invoke<void>("terminal_kill", { id }),
  getBackends: () =>
    invoke<BackendRegistry & { persisted: boolean }>("get_backends"),
  importBackends: (registry: BackendRegistry) =>
    invoke<BackendRegistry>("import_backends", { registry }),
  saveBackend: (config: BackendConfig) =>
    invoke<BackendRegistry>("save_backend", { config }),
  deleteBackend: (id: string) =>
    invoke<BackendRegistry>("delete_backend", { id }),
  setDefaultBackend: (id: string) =>
    invoke<BackendRegistry>("set_default_backend", { id }),
  checkBackendConnection: (backendId: string) =>
    invoke<boolean>("check_backend_connection", { backendId }),
  getBoard: (projectRoot: string, includeOlderDone: boolean) =>
    invoke<Board>("get_board", { projectRoot, includeOlderDone }),
  listBoardSummaries: () => invoke<BoardSummary[]>("list_board_summaries"),
  // The project's board thread id, created on first use.
  openProjectThread: (projectRoot: string) =>
    invoke<string>("open_project_thread", { projectRoot }),
  createTask: (projectRoot: string, task: NewTask) =>
    invoke<Task>("create_task", { projectRoot, task }),
  updateTask: (taskId: string, patch: TaskPatch) =>
    invoke<Task>("update_task", { taskId, patch }),
  // Into `status`, just before `beforeTaskId` (null: the end of the column).
  moveTask: (taskId: string, status: TaskStatus, beforeTaskId: string | null) =>
    invoke<Task>("move_task", { taskId, status, beforeTaskId }),
  deleteTask: (taskId: string) => invoke<void>("delete_task", { taskId }),
  // Gives the task its own worktree (git projects) and thread, and sends the
  // task as its first message. Resolves to the thread's id.
  startTask: (taskId: string, options: StartTaskOptions) =>
    invoke<string>("start_task", { taskId, options }),
  // Moves the task to Done and removes its worktree — or, without `force`,
  // reports what that would lose instead of doing anything.
  finishTask: (taskId: string, beforeTaskId: string | null, force: boolean) =>
    invoke<FinishTaskOutcome>("finish_task", { taskId, beforeTaskId, force }),
  createEpic: (projectRoot: string, epic: NewEpic) =>
    invoke<Epic>("create_epic", { projectRoot, epic }),
  updateEpic: (epicId: string, patch: EpicPatch) =>
    invoke<Epic>("update_epic", { epicId, patch }),
  deleteEpic: (epicId: string) => invoke<void>("delete_epic", { epicId }),
  setParallelMainCheckoutTasks: (projectRoot: string, allowed: boolean) =>
    invoke<void>("set_parallel_main_checkout_tasks", { projectRoot, allowed }),
  // Every turn total recorded in [from, to) (Unix seconds), deleted and
  // cleared threads' too (`db::usage_report`), for Settings > Usage.
  getUsageReport: (from: number, to: number) =>
    invoke<SpendRow[]>("get_usage_report", { from, to }),
  // Each agent's last account-quota snapshot (`acp::quota`).
  getQuotaSnapshots: () => invoke<QuotaSnapshot[]>("get_quota_snapshots"),
  // A thread's own totals, each sub-agent's and theirs added up, from rows
  // that aren't detached (`db::owner_usage`).
  getOwnerUsage: (threadId: string) =>
    invoke<OwnerUsage>("get_owner_usage", { threadId }),
  // Attachments (#73): copy a file from disk, or pasted bytes, into the
  // app's attachments folder.
  stageAttachmentPath: (path: string) =>
    invoke<Attachment>("stage_attachment_path", { path }),
  stageAttachmentBytes: async (file: File) =>
    invoke<Attachment>(
      "stage_attachment_bytes",
      new Uint8Array(await file.arrayBuffer()),
      { headers: { "x-attachment-name": encodeURIComponent(file.name) } },
    ),
  // Opens it with the OS's default app, or shows it in the file manager.
  openAttachment: (id: string, reveal: boolean) =>
    invoke<void>("open_attachment", { id, reveal }),
  // Opens a local file (an existing absolute path) with the OS's default
  // app: a Markdown link outside the thread's checkout, once confirmed.
  openPathExternally: (path: string) =>
    invoke<void>("open_path_externally", { path }),
  // Whether the backend emits `acp://debug` at all (see
  // `useDebugEventCapture`) — off, it doesn't build the inspector's JSON.
  setAcpDebugCapture: (enabled: boolean) =>
    invoke<void>("set_acp_debug_capture", { enabled }),
  armRateLimitResume: (threadId: string) =>
    invoke<void>("arm_rate_limit_resume", { threadId }),
  // The limit reset before its time: resumes the turn now.
  resumeRateLimitNow: (threadId: string) =>
    invoke<void>("resume_rate_limit_now", { threadId }),
  dismissRateLimitResume: (threadId: string) =>
    invoke<void>("dismiss_rate_limit_resume", { threadId }),
  // Forgets a pending limit (a sub-agent's, from the running banner).
  clearRateLimit: (threadId: string) =>
    invoke<void>("clear_rate_limit", { threadId }),
  reportFrontendCrash: (kind: string, message: string, stack?: string) =>
    invoke<void>("report_frontend_crash", { kind, message, stack }),
  getCrashLog: () => invoke<string>("get_crash_log"),
  clearCrashLog: () => invoke<void>("clear_crash_log"),
  // Actions and their run status are scoped to a checkout path directly
  // (primary or worktree), not a thread id — see `actions.rs`'s
  // `run_key` doc comment. Callers should pass the same resolved checkout
  // path they use as their React Query key (`useActions.ts`), not a
  // thread id.
  listActions: (checkoutPath: string) =>
    invoke<ActionSummary[]>("list_actions", { checkoutPath }),
  createAction: (checkoutPath: string, name: string, command: string) =>
    invoke<{ id: string; name: string; command: string }>("create_action", {
      checkoutPath,
      name,
      command,
    }),
  updateAction: (
    checkoutPath: string,
    id: string,
    name: string,
    command: string,
  ) => invoke<void>("update_action", { checkoutPath, id, name, command }),
  deleteAction: (checkoutPath: string, id: string) =>
    invoke<void>("delete_action", { checkoutPath, id }),
  runAction: (checkoutPath: string, id: string) =>
    invoke<string>("run_action_cmd", { checkoutPath, id }),
  stopAction: (checkoutPath: string, id: string) =>
    invoke<string>("stop_action_cmd", { checkoutPath, id }),
  // Everything a run still holds — see `runOutput.ts` for how a terminal
  // stitches this together with live `run://output` chunks.
  runSnapshot: (runId: string) =>
    invoke<RunSnapshot>("run_snapshot", { runId }),
  listBgTerminals: (ownerId: string) =>
    invoke<BgTerminalSummary[]>("list_bg_terminals", { ownerId }),
  stopBgTerminal: (id: string) => invoke<void>("stop_bg_terminal", { id }),
  // Settings > Connectivity (`remote/mod.rs`).
  getRemoteStatus: () => invoke<RemoteStatus>("get_remote_status"),
  // What's left out of the patch stays as it is.
  setRemoteSettings: (
    patch: Partial<
      Pick<RemoteStatus, "enabled" | "discoverable" | "deviceName"> &
        SendToPhones
    >,
  ) => invoke<RemoteStatus>("set_remote_settings", { patch }),
  answerPairRequest: (id: string, isAllowed: boolean) =>
    invoke<void>("answer_pair_request", { id, isAllowed }),
  revokePhone: (id: string) => invoke<RemoteStatus>("revoke_phone", { id }),
  // The Browser tab (`src-tauri/src/browser`). Rust decides what may load, and
  // reports every change of a tab's page on `browser://state`. Pages are
  // driven through `lib/browserPages.ts`, which puts these in order.
  browserSupported: () => invoke<boolean>("browser_supported"),
  // Makes the page if the tab has none, unless `url` is refused; else shows
  // the one it has and ignores `url`.
  browserOpen: (tabId: string, url: string, bounds: BrowserBounds) =>
    invoke<BrowserState>("browser_open", { tabId, url, bounds }),
  browserNavigate: (tabId: string, url: string) =>
    invoke<BrowserState>("browser_navigate", { tabId, url }),
  browserHistory: (tabId: string, action: BrowserHistoryAction) =>
    invoke<void>("browser_history", { tabId, action }),
  // Until the tab closes.
  browserAllowOnce: (tabId: string, host: string) =>
    invoke<BrowserState>("browser_allow_once", { tabId, host }),
  browserDismissBlocked: (tabId: string) =>
    invoke<void>("browser_dismiss_blocked", { tabId }),
  browserSetBounds: (tabId: string, bounds: BrowserBounds) =>
    invoke<void>("browser_set_bounds", { tabId, bounds }),
  browserSetVisible: (tabId: string, visible: boolean) =>
    invoke<void>("browser_set_visible", { tabId, visible }),
  browserFocus: (tabId: string) => invoke<void>("browser_focus", { tabId }),
  // What's on screen in the page, as a JPEG or PNG.
  browserSnapshot: (tabId: string) =>
    invoke<ArrayBuffer>("browser_snapshot", { tabId }),
  browserClose: (tabId: string) => invoke<void>("browser_close", { tabId }),
  browserClearData: () => invoke<void>("browser_clear_data"),
};

/** What `fs_ops.rs` prefixes the error of a name clash with. */
export const FS_EXISTS_ERROR = "already exists";
