// The shapes of a project's workspace: projects, files, git, terminals,
// background terminals and Actions, and the app's update and font lists.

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
  // Its place among the projects the user added; null for any other.
  listPosition: number | null;
}

// A run's output from byte `offset` on (`data` is base64) — the payload of
// `run://output`. See `run.rs`.
export interface RunOutputChunk {
  runId: string;
  offset: number;
  data: string;
}

// The return of `runSnapshot`: the output a run still holds, and the
// command it was started with.
export interface RunSnapshot extends RunOutputChunk {
  command: string | null;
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
