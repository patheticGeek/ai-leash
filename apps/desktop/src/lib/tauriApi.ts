import { invoke } from "@tauri-apps/api/core";
import type {
  ContextUsage,
  ElicitationRequest,
  OwnerUsage,
  PermissionRequest,
  QuotaSnapshot,
  RateLimitResume,
  SpendRow,
  TurnReport,
} from "./generated/threadEvents";

// A file attached to a user message (#73) — Rust's `attachments::Attachment`.
// Staged (copied into the app's attachments folder) as soon as it's added in
// the composer; the message is sent with the ids.
// AI Leash's own permission levels, least access first: the same ids as
// our ACP adapters' (Rust's `tools::PermissionLevel`).
export type PermissionLevel = "ask-first" | "auto-review" | "full-access";

export interface PtySpawned {
  id: string;
  /** The tab's saved output (an xterm snapshot, base64). */
  restored: string | null;
  /** When the shell it came from ended (unix seconds). */
  restoredEndedAt: number | null;
  /** The tab's last saved title. */
  title: string | null;
}

/** `pty://{id}/status`: what an interactive terminal's shell is doing. */
export interface TerminalStatus {
  /** A program other than the shell is in the foreground. */
  running: boolean;
  /** Its command line (Linux only). */
  program: string | null;
  /** The shell's cwd, `~`-shortened (Linux only). */
  cwd: string | null;
}

export type AttachmentKind = "image" | "text" | "binary";

// A message waiting in a thread's queue (`db::QueuedMessage`).
// A thread's latest context usage — `thread://{id}/usage` and
// `get_context_usage`. `cost` isn't shown anywhere yet.
export type ContextUsagePayload = ContextUsage;

export interface QueuedMessage {
  id: number;
  threadId: string;
  text: string;
  attachments: Attachment[];
  backendId: string;
  model: string;
  effort: string | null;
  agentMode: string | null;
  // Why its last send failed; it was put back at the head.
  error: string | null;
}

export interface Attachment {
  id: string;
  kind: AttachmentKind;
  name: string;
  // The stored copy's mime type.
  mime: string;
  // The original file's size in bytes.
  size: number;
  // Null for pasted bytes.
  originalPath: string | null;
  // Null for a binary file too big to copy (it stays a reference).
  storedPath: string | null;
  storedSize: number;
  width: number | null;
  height: number | null;
  // An image downscaled or re-encoded to fit the 5 MB cap.
  downscaled: boolean;
  // A text file over 1 MB: only its start was kept.
  truncated: boolean;
}

export interface MentionCandidate {
  path: string;
  isDir: boolean;
}

export interface DirEntryInfo {
  name: string;
  path: string;
  isDir: boolean;
  // The side panel can open it: a folder, a text file, an image or a PDF
  // (`commands.rs`'s `can_view_file`).
  canOpen: boolean;
}

// `git_status.rs`'s `FileChange`: the most significant kind of change only.
export type GitFileChange =
  | "modified"
  | "added"
  | "untracked"
  | "deleted"
  | "renamed"
  | "conflicted";

export interface GitFileStatus {
  path: string;
  change: GitFileChange;
  isStaged: boolean;
  isDir: boolean;
  origPath: string | null;
}

export interface GitStatus {
  files: GitFileStatus[];
  ignored: { path: string; isDir: boolean }[];
}

// What the Diff tab compares (`git_diff.rs`'s `DiffSource`). Tagged, so a
// later source (the last turn's edits) can carry its own fields.
export type GitDiffSource = { kind: "uncommitted" } | { kind: "branch" };

export interface GitDiffHunk {
  header: string;
  // Lines with their " "/"+"/"-" prefix.
  text: string;
}

export interface GitDiffFile {
  path: string;
  origPath: string | null;
  change: GitFileChange;
  additions: number;
  deletions: number;
  isBinary: boolean;
  isTooLarge: boolean;
  // Uncommitted only: whether the change is in the index.
  staging: "staged" | "unstaged" | "partly" | null;
  hunks: GitDiffHunk[];
}

export interface GitDiff {
  files: GitDiffFile[];
  // Branch only: the ref the merge base was taken with.
  base: string | null;
}

export interface FontFamilyInfo {
  family: string;
  monospaced: boolean;
}

export interface UpdateInfo {
  version: string;
  url: string;
}

// Wire shape of Rust's `preferences::Preferences` (camelCase). Rust owns the
// defaults and clamps every write, so treat a value read back as authoritative.
export interface Preferences {
  composeMode: boolean;
  composerMaxRows: number;
  transcriptWidth: "sm" | "md" | "lg" | "xl" | "full";
  collapseFinishedTurns: boolean;
  showNewThreadHints: boolean;
  onboardingDone: boolean;
  ideCommand: string;
  debugModeEnabled: boolean;
  debugShowIds: boolean;
  uiFontFamily: string;
  uiFontSize: number;
  codeFontFamily: string;
  codeFontSize: number;
  // Where board task threads sit in the nav panel's thread list.
  sidebarTaskThreads: "all" | "top" | "hide";
  // Nav panel threads grouped under their project, or one flat list.
  sidebarLayout: "project" | "flat";
  // Lines a terminal keeps above its screen (and saves for a restart).
  terminalScrollbackLines: number;
  // Global model defaults by thread role; empty means the backend's default.
  sideThreadDefaultBackend: string;
  sideThreadDefaultModel: string;
  sideThreadDefaultAgentMode: string;
  sideThreadDefaultEffort: string;
  sideThreadDefaultPermission: PermissionLevel;
  projectThreadDefaultBackend: string;
  projectThreadDefaultModel: string;
  projectThreadDefaultAgentMode: string;
  projectThreadDefaultEffort: string;
  projectThreadDefaultPermission: PermissionLevel;
  taskThreadDefaultBackend: string;
  taskThreadDefaultModel: string;
  taskThreadDefaultAgentMode: string;
  taskThreadDefaultEffort: string;
  taskThreadDefaultPermission: PermissionLevel;
  // Arms a thread's auto-resume as soon as it hits a usage limit, instead of
  // asking in the banner. On by default.
  autoResumeOnLimit: boolean;
  // Settings > Usage: the agents' quota bars at the foot of the nav panel.
  // On by default.
  showUsageInSidebar: boolean;
  // Settings > Usage > Limits' "Show in nav panel": the agents (registry ids)
  // whose card the nav panel shows, at most two; null until chosen (the first
  // two with a snapshot, `navPanelAgentIds`).
  sidebarUsageAgents: string[] | null;
  // Glob patterns the file-tree watcher ignores (Settings > Files).
  watcherExclude: string[];
  // Desktop notifications (Settings > Threads > Notifications): the master
  // switch, one per trigger, sound, and flashing the taskbar icon.
  notificationsEnabled: boolean;
  notifyOnComplete: boolean;
  notifyOnAsk: boolean;
  notifyOnPermission: boolean;
  notifyOnError: boolean;
  notificationSound: boolean;
  notifyAttention: boolean;
}

export interface PreferencesSnapshot {
  preferences: Preferences;
  // False until the first write, which is when leftover localStorage values
  // from before preferences moved to Rust get copied over (see
  // `data/preferences.ts`'s `bootPreferences`).
  persisted: boolean;
}

export interface ModelSummary {
  name: string;
  contextLength: number | null;
}

// One configured backend — Rust's `backend::registry::BackendConfig`.
// `model` on a native backend is the one last used on it, which is what a
// new thread starts with.
export interface NativeSettings {
  iterationLimit: number;
  contextSize: number | null;
  maxOutputTokens: number | null;
  temperature: number | null;
}

export type BackendConfig = {
  id: string;
  label: string;
  // The user's own on/off (Settings > Agents). Whether a backend can answer
  // a thread is `isUsable` (`data/backends.ts`): on, and installed.
  enabled: boolean;
  nativeSettings?: NativeSettings;
  // One of the built-in agents: turned off, never deleted. From Rust only.
  builtin?: boolean;
  // Why a built-in agent can't run on this computer (what to install). From
  // Rust only, checked again when Settings opens.
  unavailable?: string | null;
} & (
  | { kind: "ollama"; host: string; model: string }
  | {
      kind: "openAiCompatible";
      baseUrl: string;
      // Never sent back by Rust (the key lives in the OS keychain): always
      // "" from it. To Rust: a new key, or "" to keep the saved one.
      apiKey: string;
      apiKeySaved: boolean;
      model: string;
    }
  | { kind: "acp"; launchCommand: string }
);

// Every backend plus the one new threads start on — Rust-owned
// (`backends.json`), payload of `backends://changed`.
export interface BackendRegistry {
  // Set when the keychain refused a key, which is then stored unencrypted
  // in the settings file instead. Only ever set by Rust.
  keyStorageError?: string | null;
  backends: BackendConfig[];
  defaultBackendId: string;
}

export interface DetectedAgentCli {
  id: string;
  label: string;
  command: string;
  installed: boolean;
}

export interface PersistedToolCall {
  id: string | null;
  function: { name: string; arguments: unknown };
  // An ACP call's tool kind and files (`ToolCallEvent`), when it had them.
  kind?: string;
  locations?: string[];
}

export interface PersistedMessage {
  id: number;
  role: string;
  content: string;
  toolCalls: PersistedToolCall[] | null;
  createdAt: number;
  durationSeconds: number | null;
  // Set when another thread sent it (`board::messaging`): a message
  // from a task's thread or the project thread, or a note (`role: "event"`).
  fromThreadId: string | null;
  attachments: Attachment[];
  // Which follow event an older project thread note recorded (#85), shown as
  // a compact row instead of its text — see `FollowNotice`.
  notice: FollowNotice | null;
  // On a message that opened a turn: what the turn added up to, when the
  // agent reported it (`db::usage_ledger`).
  turnReport: TurnReport | null;
}

// The user started, took over or handed back a task the project thread
// followed. Following is gone; older transcripts keep these rows.
export type FollowNotice = "started" | "taken_over" | "handed_back";

// An ACP agent's "model" session config option (see
// docs/features/threads.md) — most agents don't expose one.
export interface AcpModelOptions {
  id: string; // the agent's own SessionConfigId, opaque
  name: string;
  currentValue: string;
  options: { value: string; name: string }[];
}

export interface AcpEffortOptions {
  id: string;
  name: string;
  currentValue: string;
  options: { value: string; name: string }[];
}

// An ACP agent's own modes (its "mode" session config option — e.g.
// Default/Accept Edits/Plan Mode), shown in the permission picker in
// place of AI Leash's own permission levels when the agent advertises them.
export interface AcpModeOptions {
  id: string;
  name: string;
  currentValue: string;
  options: { value: string; name: string; description: string | null }[];
}

// One entry of the ACP agent catalog — an enabled ACP backend plus the
// models/effort levels discovered for it. Rust builds it from the backend
// registry and keeps it fresh (`acp::sync_catalog_with_registry`).
export interface AcpAgentCatalogEntry {
  id: string;
  label: string;
  launchCommand: string;
  modelOptions: AcpModelOptions | null;
  effortOptions: AcpEffortOptions | null;
  modeOptions: AcpModeOptions | null;
  // Rust is still asking the agent for its models, levels and modes.
  discovering?: boolean;
}

// One slash command an ACP agent advertises. `hint` is the agent's
// placeholder text for the command's argument (e.g. "<file>"), null when
// the command takes no input.
export interface AcpCommandInfo {
  name: string;
  description: string;
  hint: string | null;
}

// What a thread's live ACP connection offers — the payload of the
// global `acp://session-options` event (published whenever any part
// changes) and of `getAcpSessionOptions`. Every field null/false when the
// thread has no connection; `connection` changes when a new one
// replaces it.
export interface AcpSessionOptions {
  threadId: string;
  connection: number | null;
  launchCommand: string | null;
  // The agent has answered and the options below are what it offers.
  ready: boolean;
  model: AcpModelOptions | null;
  effort: AcpEffortOptions | null;
  mode: AcpModeOptions | null;
  commands: AcpCommandInfo[] | null;
  // It takes `image` blocks in a prompt (`promptCapabilities.image`);
  // meaningful once `ready`.
  images: boolean;
}

// Payload of the global `permission://request` event — one listener for the
// whole app (see `NavPanel.tsx`), not per-thread, since `threadId` here is
// what routes it to the right project (see `permissionForThread` in
// `store.ts`).
export type PermissionRequestPayload = PermissionRequest;

// One selectable value of an enum-like property (`oneOf`/`anyOf` entry).
export interface ElicitationEnumOption {
  const: string;
  title: string;
  description?: string;
}

// The subset of JSON Schema an ACP `elicitation/create` form may request —
// mirrors `ElicitationPropertySchema` in the protocol schema. Anything whose
// `type` isn't one of these arrives as the last, open-ended variant.
export type ElicitationPropertySchema =
  | {
      type: "string";
      title?: string;
      description?: string;
      minLength?: number;
      maxLength?: number;
      pattern?: string;
      format?: "email" | "uri" | "date" | "date-time";
      default?: string;
      enum?: string[];
      oneOf?: ElicitationEnumOption[];
    }
  | {
      type: "number" | "integer";
      title?: string;
      description?: string;
      minimum?: number;
      maximum?: number;
      default?: number;
    }
  | {
      type: "boolean";
      title?: string;
      description?: string;
      default?: boolean;
    }
  | {
      type: "array";
      title?: string;
      description?: string;
      minItems?: number;
      maxItems?: number;
      items:
        | { type: "string"; enum: string[] }
        | { anyOf: ElicitationEnumOption[] };
      default?: string[];
    }
  | {
      type: string;
      title?: string;
      description?: string;
      [key: string]: unknown;
    };

export interface ElicitationSchema {
  type: "object";
  title?: string;
  description?: string;
  properties: Record<string, ElicitationPropertySchema>;
  required?: string[];
}

// Payload of the global `elicitation://request` event — the agent asking the
// user a structured question mid-turn (ACP `elicitation/create`, form mode).
// Same routing as `PermissionRequestPayload`: one app-wide listener, and
// `threadId` picks the project whose composer shows it.
// Rust passes the schema through as-is, so it's typed here.
export type ElicitationRequestPayload = Omit<ElicitationRequest, "schema"> & {
  schema: ElicitationSchema;
};

export type ElicitationContentValue = string | number | boolean | string[];

export type ElicitationAnswer =
  | { action: "accept"; content: Record<string, ElicitationContentValue> }
  | { action: "decline" }
  | { action: "cancel" };

// What a fresh thread's system prompt is built from (`context.rs`'s
// `StartingContext`).
export interface StartingContext {
  // "Global AGENTS.md" first if there is one, then the root's "AGENTS.md".
  agentsMd: string[];
  globalMemory: boolean;
  projectMemory: boolean;
  skills: number;
  actions: number;
}

export interface SubAgentSummary {
  id: string;
  ownerThreadId: string;
  description: string;
  status: "running" | "done" | "error";
  startedAt: number; // epoch seconds, matches PersistedMessage.createdAt
  finishedAt: number | null;
  model: string;
  effort: string | null;
  // When the usage limit it stopped on resets (epoch ms), while that limit
  // is pending; null while it runs or once it's over.
  rateLimitResetAt: number | null;
}

// One row of `list_threads` — every top-level thread across
// every known project (excludes sub-agent threads, which have their
// own `SubAgentSummary`/Sub-agents nav panel instead).
export interface ThreadSummary {
  id: string;
  projectId: string | null;
  // `null` for a thread that belongs to no project — it runs in the threads
  // folder (`getThreadsRoot`, the home directory) — see `isProjectless`.
  projectRoot: string | null;
  title: string | null;
  updatedAt: number; // epoch seconds, matches SubAgentSummary.startedAt
  // When the agent last replied (its latest assistant message, epoch
  // seconds), or null before the first reply. `updatedAt` also moves on the
  // user's own messages, so the nav panel's reply age reads this instead.
  lastReplyAt: number | null;
  // Completing a task thread also finishes its associated task.
  done: boolean;
  // Non-null only when this thread runs in a worktree instead of the
  // project's primary checkout — see `BranchBar`. Never a branch name: what
  // that path has checked out can change from outside the app, so the
  // frontend always reads it live (see `watchGitBranch`) instead of trusting
  // a stored value.
  worktreePath: string | null;
  // Persisted backend choice and permission level — see
  // `store/selectionSlice.ts` and `store/permissionSlice.ts`. `backend` is
  // a backend id (`BackendConfig.id`); `model`/`effort`/`agentMode` are
  // meaningless without it.
  backend: string | null;
  model: string | null;
  effort: string | null;
  agentMode: string | null;
  permissionMode: string | null;
  // "project" for a project's board thread (shown as the board, not in the
  // thread list) — see `api.openProjectThread`.
  role: string | null;
  // The board task this thread was started for, if any.
  taskId: string | null;
  taskNumber: number | null;
}

export interface GitBranch {
  name: string;
  isCurrent: boolean;
}

export interface GitWorktree {
  path: string;
  branch: string | null;
  isPrimary: boolean;
}

export interface ProjectSummary {
  id: string;
  rootPath: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  lastOpenedAt: number | null;
  // The project's icon, relative to its root, or null when it has none
  // (`project_icon.rs`). `api.projectIcon` reads it.
  iconPath: string | null;
}

// A run's output from byte `offset` on (`data` is base64) — the payload of
// `run://output` and the return of `runSnapshot`. See `run.rs`.
export interface RunOutputChunk {
  runId: string;
  offset: number;
  data: string;
}

// One of an agent's background terminals (`bg_terminals.rs`): started by
// the `shell` tool's background mode (`origin` "tool") or by an ACP agent's
// own `terminal/create` ("acp"). Its output is the run `id` (`runSnapshot`,
// `run://output`).
export interface BgTerminalSummary {
  id: string;
  threadId: string;
  command: string;
  // A short name the agent gave it (`shell`'s `title`), or null.
  title: string | null;
  cwd: string;
  origin: "tool" | "acp";
  status: "running" | "exited" | "stopped";
  exitCode: number | null;
  startedAt: number;
  endedAt: number | null;
  // The live process's pty, for typing and resizes; null once it ended.
  ptyId: string | null;
}

// What runs under one thread (`list_running_under_threads`): its running
// sub-agents and the background terminals it or they started.
export interface RunningUnder {
  subAgents: number;
  commands: number;
}

export interface ActionSummary {
  id: string;
  name: string;
  command: string;
  running: boolean;
  startedAt: number | null;
  ptyId: string | null;
  // The current or most recent run (see `run.rs`) — kept after it ends, so
  // these also describe how the last run finished. All null if never run.
  runId: string | null;
  status: "running" | "exited" | "stopped" | null;
  exitCode: number | null;
  endedAt: number | null;
  // The action last run in this checkout — persisted, so it outlives a stop
  // or app restart (unlike `startedAt`). None is set if nothing has run yet
  // or that action was deleted.
  lastRun: boolean;
}

export type TaskStatus = "backlog" | "todo" | "in_progress" | "review" | "done";
export type TaskPriority = "urgent" | "high" | "medium" | "low";
export type TaskSize = "xs" | "s" | "m" | "l" | "xl";

// Values a task can override from Settings.
export interface TaskAgentSettings {
  modelBackendId?: string | null;
  model?: string | null;
  // The effort level.
  effort?: string | null;
  // AI Leash's own permission level.
  permissionMode?: PermissionLevel | null;
  // An ACP agent's own mode, for agents that have modes.
  agentMode?: string | null;
}

// Agent/model selection used only when starting a task.
export interface AgentDefaults extends TaskAgentSettings {
  backendId?: string | null;
}

// One card on a project's board — Rust's `db::Task`.
export interface Task {
  id: string;
  projectId: string;
  epicId: string | null;
  // Per-project `#N`, never reused.
  number: number;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  size: TaskSize | null;
  // Order within its column (ascending).
  position: number;
  // The task's thread, once started.
  threadId: string | null;
  // Started by the project thread (`start_task`), so its thread reports back
  // there when it's done.
  startedByProject: boolean;
  createdAt: number; // epoch seconds
  updatedAt: number;
  startedAt: number | null;
  completedAt: number | null;
  agent: TaskAgentSettings;
}

export interface Epic {
  id: string;
  projectId: string;
  title: string;
  description: string;
  color: string;
  position: number;
  archived: boolean;
  createdAt: number;
  updatedAt: number;
}

// Everything one board shows — `get_board`.
export interface Board {
  tasks: Task[];
  epics: Epic[];
  // All done tasks, including the older ones `tasks` leaves out.
  doneCount: number;
  parallelMainCheckoutTasks: boolean;
}

export interface BoardSummary {
  projectRoot: string;
  backlog: number;
  todo: number;
  inProgress: number;
  review: number;
  done: number;
}

export interface NewTask {
  title: string;
  description?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  size?: TaskSize | null;
  epicId?: string | null;
  agent?: TaskAgentSettings;
}

// Absent fields are left alone; `null` clears `size`/`epicId`.
export type TaskPatch = Partial<
  Pick<
    Task,
    "title" | "description" | "status" | "priority" | "size" | "epicId"
  >
> & { agent?: TaskAgentSettings };

export interface NewEpic {
  title: string;
  description?: string;
  color?: string;
}

export type EpicPatch = Partial<
  Pick<Epic, "title" | "description" | "color" | "archived">
>;

// How to start a board task — all optional (Rust's `StartOptions`).
export interface StartTaskOptions {
  backendId?: string;
  model?: string;
  effort?: string | null;
  agentMode?: string | null;
  permissionLevel?: PermissionLevel | null;
}

// What removing a task's worktree would lose.
export interface WorktreeChanges {
  uncommitted: string[];
  unmergedCommits: string[];
}

export type FinishTaskOutcome =
  | { outcome: "done"; task: Task }
  | { outcome: "needsConfirmation"; changes: WorktreeChanges };

export type ThreadDoneOutcome =
  | { outcome: "done"; task: Task | null }
  | { outcome: "needsConfirmation"; task: Task; changes: WorktreeChanges };

export const api = {
  // Returns the project's stable UUID (`db::ensure_project`'s id), created
  // the first time this path is opened and stable across renames of the
  // folder afterward — see `projectSlice.ts`'s `projectId`.
  setProjectRoot: (path: string) =>
    invoke<string>("set_project_root", { path }),
  getProjectRoot: () => invoke<string | null>("get_project_root"),
  // Locks in a thread's own checkout — `cwd` is what its tools/shell/
  // ACP subprocess actually run in, `projectRoot` stays the primary repo
  // root either way (project identity). See `BranchBar`. `null` for a
  // projectless thread, which Rust always runs in the threads folder.
  setThreadRoot: (threadId: string, projectRoot: string | null, cwd: string) =>
    invoke<void>("set_thread_root", {
      threadId,
      projectRoot: projectRoot ?? "",
      cwd,
    }),
  // Where threads without a project run: the home directory.
  getThreadsRoot: () => invoke<string>("get_threads_root"),
  // Shows `cwd` (file tree, thread-less file/terminal commands) with no
  // thread behind it — a still-unsent new thread's checkout.
  setViewRoot: (cwd: string) => invoke<void>("set_view_root", { cwd }),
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
  // The new-thread screen's "starts with" row — see `context.rs`'s
  // `starting_context`.
  // `null` for a projectless new thread: only the global sources.
  getStartingContext: (checkoutPath: string | null) =>
    invoke<StartingContext>("get_starting_context", { checkoutPath }),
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
  searchMentions: (checkoutPath: string, query: string) =>
    invoke<MentionCandidate[]>("search_mentions", { checkoutPath, query }),
  // `threadId` null: the checkout currently shown (a new thread's).
  readFileText: (threadId: string | null, path: string) =>
    invoke<string>("read_file_text", { threadId, path }),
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
  listBackendModels: (backendId: string) =>
    invoke<ModelSummary[]>("list_backend_models", { backendId }),
  // Whether `model` accepts images; null when it can't be told.
  modelSupportsVision: (backendId: string, model: string) =>
    invoke<boolean | null>("model_supports_vision", { backendId, model }),
  checkBackendConnection: (backendId: string) =>
    invoke<boolean>("check_backend_connection", { backendId }),
  loadThreadHistory: (threadId: string) =>
    invoke<PersistedMessage[]>("load_thread_history", { threadId }),
  setMessageDuration: (threadId: string, seconds: number) =>
    invoke<void>("set_message_duration", { threadId, seconds }),
  getThreadTitle: (threadId: string) =>
    invoke<string | null>("get_thread_title", { threadId }),
  setThreadTitle: (threadId: string, title: string | null) =>
    invoke<void>("set_thread_title", { threadId, title }),
  setThreadDone: (
    threadId: string,
    done: boolean,
    confirmedTaskId: string | null = null,
  ) =>
    invoke<ThreadDoneOutcome>("set_thread_done", {
      threadId,
      done,
      confirmedTaskId,
    }),
  setThreadBackend: (
    threadId: string,
    projectRoot: string | null,
    backend: string,
    model: string | null,
    effort: string | null,
    agentMode: string | null,
  ) =>
    invoke<void>("set_thread_backend", {
      threadId,
      projectRoot: projectRoot ?? "",
      selection: { backend, model, effort, agentMode },
    }),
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
  deleteProjectBoard: (projectRoot: string) =>
    invoke<void>("delete_project_board", { projectRoot }),
  // The thread's latest context usage, kept in memory by Rust for the
  // app's lifetime (`thread::usage`); null until a turn has reported one.
  getContextUsage: (threadId: string) =>
    invoke<ContextUsagePayload | null>("get_context_usage", { threadId }),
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
  clearThread: (threadId: string) => invoke<void>("clear_thread", { threadId }),
  // Every thread operation names the backend by id; Rust resolves it.
  compactThread: (threadId: string, backendId: string, model: string) =>
    invoke<string>("compact_thread", { threadId, backendId, model }),
  sendPrompt: (
    threadId: string,
    backendId: string,
    model: string,
    effort: string | null,
    agentMode: string | null,
    message: string,
    // Staged attachments' ids (`stageAttachment*`).
    attachments: string[],
  ) =>
    invoke<void>("send_prompt", {
      threadId,
      backendId,
      model,
      effort,
      agentMode,
      message,
      attachments,
    }),
  // The message queue (#122), owned by the backend — see `thread/queue.rs`.
  // Changes arrive on `thread://queue` (`data/queuedMessages.ts`).
  queueMessage: (
    threadId: string,
    text: string,
    // Staged attachments' ids.
    attachments: string[],
    backendId: string,
    model: string,
    effort: string | null,
    agentMode: string | null,
  ) =>
    invoke<void>("queue_message", {
      threadId,
      text,
      attachments,
      backendId,
      model,
      effort,
      agentMode,
    }),
  listQueuedMessages: (threadId: string) =>
    invoke<QueuedMessage[]>("list_queued_messages", { threadId }),
  editQueuedMessage: (id: number, text: string) =>
    invoke<void>("edit_queued_message", { id, text }),
  removeQueuedMessage: (id: number) =>
    invoke<void>("remove_queued_message", { id }),
  moveQueuedMessage: (id: number, index: number) =>
    invoke<void>("move_queued_message", { id, index }),
  // Sends it now if the thread is idle, else stops the running turn so it
  // goes as that turn ends.
  sendQueuedMessageNow: (id: number) =>
    invoke<void>("send_queued_message_now", { id }),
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
  discardAttachment: (id: string) => invoke<void>("discard_attachment", { id }),
  // Opens it with the OS's default app, or shows it in the file manager.
  openAttachment: (id: string, reveal: boolean) =>
    invoke<void>("open_attachment", { id, reveal }),
  // Opens a local file (an existing absolute path) with the OS's default
  // app: a Markdown link outside the thread's checkout, once confirmed.
  openPathExternally: (path: string) =>
    invoke<void>("open_path_externally", { path }),
  retryLast: (
    threadId: string,
    backendId: string,
    model: string,
    effort: string | null,
  ) =>
    invoke<void>("retry_last", {
      threadId,
      backendId,
      model,
      effort,
    }),
  warmThread: (threadId: string, backendId: string) =>
    invoke<void>("warm_thread", { threadId, backendId }),
  cancelPrompt: (threadId: string) =>
    invoke<void>("cancel_prompt", { threadId }),
  // The `!command` thread-input escape — runs `command` as a shell command
  // directly (no LLM turn, no permission prompt) and returns its output;
  // the backend also records it as a real tool-call/result pair (see
  // `run_shell_command` in `tools.rs`), so callers don't need to touch
  // `entries` themselves — the existing `tool_call`/`tool_result` listeners
  // in `ThreadView.tsx` pick it up the same as a live agent turn would.
  runShellCommand: (threadId: string, command: string) =>
    invoke<string>("run_shell_command", { threadId, command }),
  // Whether the backend emits `acp://debug` at all (see
  // `useDebugEventCapture`) — off, it doesn't build the inspector's JSON.
  setAcpDebugCapture: (enabled: boolean) =>
    invoke<void>("set_acp_debug_capture", { enabled }),
  getRateLimitResume: (threadId: string) =>
    invoke<RateLimitResume | null>("get_rate_limit_resume", { threadId }),
  armRateLimitResume: (threadId: string) =>
    invoke<void>("arm_rate_limit_resume", { threadId }),
  dismissRateLimitResume: (threadId: string) =>
    invoke<void>("dismiss_rate_limit_resume", { threadId }),
  // Forgets a pending limit (a sub-agent's, from the running banner).
  clearRateLimit: (threadId: string) =>
    invoke<void>("clear_rate_limit", { threadId }),
  getAcpSessionOptions: (threadId: string) =>
    invoke<AcpSessionOptions>("get_acp_session_options", { threadId }),
  // Picks a model/effort/mode on the live connection (an ACP agent's own
  // config options).
  setThreadModel: (threadId: string, value: string) =>
    invoke<void>("set_thread_model", { threadId, value }),
  setThreadEffort: (threadId: string, value: string) =>
    invoke<void>("set_thread_effort", { threadId, value }),
  setThreadMode: (threadId: string, value: string) =>
    invoke<void>("set_thread_mode", { threadId, value }),
  getAcpAgentCatalog: () =>
    invoke<AcpAgentCatalogEntry[]>("get_acp_agent_catalog"),
  listSubAgents: (threadId: string) =>
    invoke<SubAgentSummary[]>("list_sub_agents", { threadId }),
  // One sub-agent by its own id, whoever spawned it; null once it's gone.
  getSubAgent: (subThreadId: string) =>
    invoke<SubAgentSummary | null>("get_sub_agent", { subThreadId }),
  // The one sub-agent whose id starts with `handle` (an agent reply's
  // `@thread:<handle>`); null for none, or more than one.
  findSubAgent: (handle: string) =>
    invoke<SubAgentSummary | null>("find_sub_agent", { handle }),
  deleteSubAgent: (subThreadId: string) =>
    invoke<void>("delete_sub_agent", { subThreadId }),
  listThreads: () => invoke<ThreadSummary[]>("list_threads"),
  // The `@` picker's threads in `threadId`: its project's threads and its own
  // side threads (`list_mention_threads`).
  // One thread's row, hidden or not, or null once it's gone (`get_thread`).
  getThread: (threadId: string) =>
    invoke<ThreadSummary | null>("get_thread", { threadId }),
  listMentionThreads: (threadId: string) =>
    invoke<ThreadSummary[]>("list_mention_threads", { threadId }),
  listProjects: () => invoke<ProjectSummary[]>("list_projects"),
  // A project's icon as a `data:` URL, or null when it has none.
  projectIcon: (projectRoot: string) =>
    invoke<string | null>("project_icon", { projectRoot }),
  deleteThread: (threadId: string) =>
    invoke<void>("delete_thread", { threadId }),
  // Makes `sideThreadId` a side thread of `mainThreadId` (or re-opens it)
  // and returns its row — see `open_side_thread` in `thread/history.rs`.
  openSideThread: (mainThreadId: string, sideThreadId: string) =>
    invoke<ThreadSummary>("open_side_thread", {
      mainThreadId,
      sideThreadId,
    }),
  // `feedback`: what to change, with a rejected plan.
  respondPermission: (id: string, approved: boolean, feedback?: string) =>
    invoke<void>("respond_permission", {
      id,
      approved,
      feedback: feedback?.trim() || null,
    }),
  // `persist: false` only forces the flag off without touching the saved
  // choice — see `set_permission_mode`'s doc comment in permissions.rs. The
  // bypass flag itself always flips in memory either way.
  setPermissionMode: (
    threadId: string,
    projectRoot: string | null,
    level: PermissionLevel,
    persist: boolean,
  ) =>
    invoke<void>("set_permission_mode", {
      threadId,
      projectRoot: projectRoot ?? "",
      level,
      persist,
    }),
  respondElicitation: (id: string, answer: ElicitationAnswer) =>
    invoke<void>("respond_elicitation", { id, answer }),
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
    invoke<RunOutputChunk>("run_snapshot", { runId }),
  listBgTerminals: (ownerId: string) =>
    invoke<BgTerminalSummary[]>("list_bg_terminals", { ownerId }),
  stopBgTerminal: (id: string) => invoke<void>("stop_bg_terminal", { id }),
  // Keyed by thread id; only threads with something running.
  listRunningUnderThreads: () =>
    invoke<Record<string, RunningUnder>>("list_running_under_threads"),
};

/** What `fs_ops.rs` prefixes the error of a name clash with. */
export const FS_EXISTS_ERROR = "already exists";
