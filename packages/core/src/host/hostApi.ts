// What an app asks of the AI Leash that runs the threads, whichever way it
// reaches it: the desktop app calls its own backend (`apps/desktop`'s
// `lib/hostApi.ts`, over Tauri), the phone a computer on the network
// (`apps/mobile`'s `host/remoteHost.ts`, over its connection). Code both apps
// use (`@ai-leash/client`) takes a `HostApi` and knows neither.
//
// Types only. It has what the phone can use so far, and grows with it: one
// group per group of the phone's methods (`threads`, `compose`, `board`,
// `review`, `files`, `git`, `preferences`, `drafts`, …). What only a desktop has (windows, fonts, updates) never goes
// in here.

import type { ComposePick, NewWorktree } from "../remote/index.ts";
import type { ThreadEvent, ThreadEventType } from "../transcript/index.ts";
import type {
  AgentDefaults,
  Attachment,
  Board,
  BoardSummary,
  ContextUsagePayload,
  DirEntryInfo,
  Epic,
  EpicPatch,
  GitBranch,
  GitDiffFile,
  GitDiffSource,
  GitStatus,
  GitWorktree,
  HostPreferences,
  MentionCandidate,
  NewEpic,
  NewTask,
  PersistedMessage,
  ProjectSummary,
  QueuedMessage,
  QuotaSnapshot,
  RateLimitResume,
  StartingContext,
  Task,
  TaskPatch,
  TaskStatus,
  ThreadSummary,
  WorktreeChanges,
} from "../types/index.ts";
import type { CommentAnchor, ReviewComment } from "../workspace/index.ts";

export interface HostApi {
  threads: ThreadsApi;
  compose: ComposeApi;
  newThread: NewThreadApi;
  threadActions: ThreadActionsApi;
  usage: UsageApi;
  board: BoardApi;
  review: ReviewApi;
  files: FilesApi;
  git: GitApi;
  preferences: PreferencesApi;
  drafts: DraftsApi;
}

/** Reading threads. Every call rejects when the host can't be reached. */
export interface ThreadsApi {
  /** Every top-level thread, of every project. */
  list: () => Promise<ThreadSummary[]>;
  listProjects: () => Promise<ProjectSummary[]>;
  /** One thread's row, also one `list` leaves out (a side thread); null once
   * it's gone. */
  get: (threadId: string) => Promise<ThreadSummary | null>;
  /** The saved transcript, a sub-agent's too: all of it, or its last page from
   * a host that gives one at a time. `before` is an earlier page's, for the
   * page before that. While a turn runs it can be behind the events: a message
   * is saved once it's whole. */
  loadHistory: (threadId: string, before?: number) => Promise<HistoryPage>;
  /** The latest there was; null until a turn has reported one. */
  getContextUsage: (threadId: string) => Promise<ContextUsagePayload | null>;
  /** The usage limit it waits on, if any. */
  getRateLimitResume: (threadId: string) => Promise<RateLimitResume | null>;
  /** Its events from now on, a sub-agent's too, in order. */
  subscribe: (threadId: string, listener: ThreadListener) => HostSubscription;
}

export interface HistoryPage {
  /** Oldest first. */
  messages: PersistedMessage[];
  /** There are older ones: what to ask for the page with them. */
  before?: number;
}

export interface ThreadListener {
  /** Only these; all of them when left out. */
  types?: readonly ThreadEventType[];
  onEvent: (event: ThreadEvent) => void;
  /** The connection was gone for a while and is back, so there may be events
   * that never came: read again what they would have changed. Never called
   * by a host in the same app. */
  onMissed?: () => void;
  /** What was in the thread is gone, or something else now (it was cleared, or
   * compacted): start over. A host in the same app calls it only when that
   * was done from elsewhere, such as a phone. */
  onReplaced?: () => void;
}

export interface HostSubscription {
  /** Resolves once it's listening: nothing that happens after is missed.
   * Stays pending while the host can't be reached, and rejects when it won't
   * say anything about the thread. */
  ready: Promise<void>;
  close: () => void;
}

/** Writing in threads. A call resolves once it's done or has started: what
 * comes of it comes as the thread's events. It rejects with what the user is to
 * know. */
export interface ComposeApi {
  /** To the thread's agent. */
  send: (message: OutgoingMessage) => Promise<void>;
  /** Behind the turn that runs, once that ends. A host far away does the same
   * for both, as it alone knows whether one still runs. */
  queue: (message: OutgoingMessage) => Promise<void>;
  /** Ends the turn that runs. What's queued stays. */
  stop: (threadId: string) => Promise<void>;
  /** The last message once more. */
  retry: (threadId: string, agent: AgentPick | null) => Promise<void>;
  /** In the thread's folder; its output becomes part of the thread. */
  runCommand: (threadId: string, command: string) => Promise<void>;
  clear: (threadId: string) => Promise<void>;
  /** Puts a summary in the transcript's place, and gives it. Null from a host
   * that has its listeners start over instead (`onReplaced`). */
  compact: (
    threadId: string,
    agent: AgentPick | null,
  ) => Promise<string | null>;

  /** Next to go first. */
  listQueue: (threadId: string) => Promise<QueueItem[]>;
  editQueued: (item: QueueItemRef, text: string) => Promise<void>;
  removeQueued: (item: QueueItemRef) => Promise<void>;
  /** `index`: its new place, 0 for the next to go. */
  moveQueued: (item: QueueItemRef, index: number) => Promise<void>;
  /** Ends a turn that runs, for it. */
  sendQueuedNow: (item: QueueItemRef) => Promise<void>;
  /** The whole queue after each change, whoever made it. `onMissed` as a
   * `ThreadListener`'s. */
  subscribeQueue: (
    threadId: string,
    onQueue: (messages: QueueItem[]) => void,
    onMissed?: () => void,
  ) => HostSubscription;

  /** Files and folders to mention, the best match first. A host in the same app
   * goes by the folder, which a thread that isn't sent yet has too; one far
   * away by the thread, and keeps its folders to itself. */
  searchFiles: (
    query: string,
    from: { threadId: string | null; checkoutPath: string | null },
  ) => Promise<MentionCandidate[]>;
  /** What can be mentioned in it: its project's threads and its own side
   * threads. */
  listMentionThreads: (threadId: string) => Promise<MentionThread[]>;

  /** Puts a file where the thread's agent can read it, for a message that's
   * sent next. */
  attach: (file: FileSource, options?: AttachOptions) => Promise<Attachment>;
  /** One that won't be sent after all. */
  discardAttachment: (attachmentId: string) => Promise<void>;

  /** Its agent starts a session anew, after it couldn't take up the old one
   * (`acpRestoreFailed`). */
  newSession: (threadId: string, agent: AgentPick | null) => Promise<void>;
  /** Whether the model that answers can see images. Null: nobody can say, or
   * the agent tells it itself (`ComposeOptions.refusesImages`). */
  seesImages: (
    threadId: string,
    agent: AgentPick | null,
  ) => Promise<boolean | null>;
}

export interface OutgoingMessage {
  threadId: string;
  text: string;
  /** Ids of what `attach` gave. */
  attachments: readonly string[];
  agent: AgentPick | null;
}

/** Who answers, as the app's own picker has it. Null where the host keeps that:
 * it takes what's picked for the thread. */
export interface AgentPick {
  backendId: string;
  model: string;
  effort: string | null;
  agentMode: string | null;
}

export interface QueueItemRef {
  threadId: string;
  id: number;
}

export interface QueueItem
  extends Pick<QueuedMessage, "id" | "text" | "attachments" | "error"> {
  /** `text` is only its beginning: it can't be edited from this. */
  isCut?: boolean;
}

export type MentionThread = Pick<
  ThreadSummary,
  "id" | "title" | "taskNumber" | "role"
>;

/** A file of the device the app runs on. */
export interface FileSource {
  name: string;
  /** In bytes. */
  size: number;
  /** Those from `start` up to `end`. */
  read: (start: number, end: number) => Promise<Uint8Array<ArrayBuffer>>;
}

export interface AttachOptions {
  /** An `AbortSignal`: once it's `aborted`, the rest isn't sent. */
  signal?: { readonly aborted: boolean };
  /** How much has gone over, from 0 to 1. */
  onProgress?: (done: number) => void;
}

/** Starting threads. There's no thread until its first message is sent, so
 * what's asked before that is about the place it will work in. */
export interface NewThreadApi {
  /** Where a thread of the project can work. Null: it doesn't use git, and its
   * folder is all there is. */
  listCheckouts: (projectRoot: string) => Promise<ProjectCheckouts | null>;
  /** What the agent is given there before it's asked anything. */
  getStartingContext: (place: NewThreadPlace) => Promise<StartingContext>;
  /** As `ComposeApi`'s, for one that isn't sent yet. */
  searchFiles: (
    query: string,
    place: NewThreadPlace,
  ) => Promise<MentionCandidate[]>;
  listMentionThreads: (projectRoot: string | null) => Promise<MentionThread[]>;
  /** Creates the thread and sends its first message. After a failure that
   * leaves open whether it was done, the same `threadId` asks for the same
   * thread again. */
  start: (thread: NewThread) => Promise<void>;
}

/** Also a `ThreadSummary`'s two. */
export interface NewThreadPlace {
  /** Null: no project, in the user's home folder. */
  projectRoot: string | null;
  /** Null: the main checkout. */
  worktreePath: string | null;
}

export interface ProjectCheckouts {
  /** The main checkout's; null while no branch is checked out. */
  branch: string | null;
  /** Files in the main checkout with changes that aren't committed. */
  changedFiles: number;
  /** Besides the main checkout. */
  worktrees: { path: string; branch: string | null }[];
  /** The ones checked out last come first. */
  branches: string[];
}

export interface NewThread extends NewThreadPlace {
  /** A new UUID. */
  threadId: string;
  /** Made for it, in place of `worktreePath`. */
  newWorktree?: NewWorktree;
  /** Who answers. What's left out is as the host starts threads. */
  picks: ComposePick;
  text: string;
  /** Ids of what `ComposeApi.attach` gave. */
  attachments: readonly string[];
  /** Runs in the thread's folder, in place of a message. */
  command?: string;
}

/** What the user does to a thread itself. A call resolves once it's done, and
 * rejects with what the user is to know. */
export interface ThreadActionsApi {
  /** Its agent leaves the name alone from then on. */
  rename: (threadId: string, title: string) => Promise<void>;
  /** Done also finishes the board task it works on, if any, and removes its
   * worktree. When that would lose work, nothing is done and it resolves with
   * what: once the user agreed, call it again with that task's id. */
  setDone: (
    threadId: string,
    isDone: boolean,
    confirmedTaskId?: string,
  ) => Promise<LosesWork | null>;
  /** For good, with its sub-agents and side threads. What runs is stopped
   * first. A side thread, too. */
  delete: (threadId: string) => Promise<void>;
  /** Makes `sideThreadId`, a new UUID, a side thread of `threadId`, unless it
   * is one already. */
  openSideThread: (threadId: string, sideThreadId: string) => Promise<void>;
  /** One that has ended. */
  deleteSubAgent: (subAgentId: string) => Promise<void>;
  /** A background terminal of its or a sub-agent's. The agent is told that it
   * was the user. */
  stopTerminal: (terminalId: string) => Promise<void>;
}

/** Usage limits: what's used of them, and a turn that stopped at one. What a
 * thread waits on is `ThreadsApi.getRateLimitResume`; what each of these makes
 * of it comes as the thread's `rate_limit` event. */
export interface UsageApi {
  /** Each agent's account, as it last said. */
  listQuotas: () => Promise<QuotaSnapshot[]>;
  /** The turn goes on by itself once the limit resets. */
  resumeAtReset: (threadId: string) => Promise<void>;
  /** The limit is over before its time: the turn goes on now, as do others that
   * were to go on by themselves and wait on the same agent. */
  resumeNow: (threadId: string) => Promise<void>;
  /** The turn doesn't go on, and this limit isn't mentioned again. */
  dismissLimit: (threadId: string) => Promise<void>;
  /** A sub-agent's: nobody waits for it any more. */
  forgetLimit: (subAgentId: string) => Promise<void>;
}

/** What finishing a task would take away with its worktree. */
export interface LosesWork {
  task: { id: string; number: number };
  changes: WorktreeChanges;
}

/** A project's board, its tasks and epics. A call resolves once it's done, and
 * rejects with what the user is to know; whoever follows the board hears of it
 * too. */
export interface BoardApi {
  get: (
    projectRoot: string,
    options?: {
      /** Also the tasks done more than 30 days ago. */
      includeOlderDone?: boolean;
    },
  ) => Promise<ProjectBoard>;
  /** Of every project that has tasks. */
  listSummaries: () => Promise<BoardSummary[]>;
  /** The id of the project's own thread, which is made if there's none yet. */
  openProjectThread: (projectRoot: string) => Promise<string>;
  createTask: (projectRoot: string, task: NewTask) => Promise<Task>;
  /** What's left out stays. Not into Done, as the next. */
  updateTask: (taskId: string, patch: TaskPatch) => Promise<void>;
  /** `beforeId`: null for the column's end. Within Done, but not into it: that's
   * `finishTask`. */
  moveTask: (
    taskId: string,
    status: TaskStatus,
    beforeId: string | null,
  ) => Promise<void>;
  /** Its thread stays. */
  deleteTask: (taskId: string) => Promise<void>;
  /** Gives it a thread that starts on it, in a git repository in a worktree of
   * its own, and resolves with that thread's id. `agent`: null for what's set
   * for the task. */
  startTask: (taskId: string, agent: AgentDefaults | null) => Promise<string>;
  /** Moves it to Done, with its thread, and removes its worktree. When that
   * would lose work, nothing is done and it resolves with what: once the user
   * agreed, call it again with `isConfirmed`. */
  finishTask: (
    taskId: string,
    options?: {
      isConfirmed?: boolean;
      /** Its place in Done; the end when left out. */
      beforeId?: string | null;
    },
  ) => Promise<WorktreeChanges | null>;
  createEpic: (projectRoot: string, epic: NewEpic) => Promise<Epic>;
  updateEpic: (epicId: string, patch: EpicPatch) => Promise<void>;
  /** Its tasks stay, without one. */
  deleteEpic: (epicId: string) => Promise<void>;
  /** Takes it out of the app, with its board and every thread in it. Its folder
   * stays. */
  removeProject: (projectRoot: string) => Promise<void>;
  /** Says when `get` may have something else to say, whoever changed it.
   * `onMissed` as a `ThreadListener`'s. */
  subscribe: (
    projectRoot: string,
    onChange: () => void,
    onMissed?: () => void,
  ) => HostSubscription;
}

/** A host far away leaves its tasks' descriptions and agents empty: a board can
 * have many. */
export interface ProjectBoard extends Board {
  /** Its tasks work in the project's one folder, which isn't a git repository.
   * Left out by a host in the same app, which can look. */
  isSharedCheckout?: boolean;
}

/** What changed in a checkout, and the comments on it: drafts, until they're
 * sent to their thread's agent as one message. Whoever leaves one, every app
 * has it. */
export interface ReviewApi {
  /** Null: the checkout isn't in a git repository. Rejects with why, if there's
   * nothing to compare it with. */
  getDiff: (
    checkout: HostCheckout,
    source: GitDiffSource["kind"],
  ) => Promise<HostDiff | null>;
  /** One file of it, whole. Null once nothing in it changed any more. */
  getFileDiff: (
    checkout: HostCheckout,
    source: GitDiffSource["kind"],
    file: Pick<GitDiffFile, "path" | "origPath">,
  ) => Promise<HostDiffFile | null>;
  /** In the order they were left. */
  listComments: (threadId: string) => Promise<HostComment[]>;
  /** Its id is a new UUID. After a failure that leaves open whether it was
   * done, the same one again is there once. */
  addComment: (threadId: string, comment: ReviewComment) => Promise<void>;
  editComment: (threadId: string, id: string, body: string) => Promise<void>;
  /** Those that are gone already are fine. */
  deleteComments: (threadId: string, ids: readonly string[]) => Promise<void>;
  /** Says when `listComments` may have something else to say, whoever changed
   * it. `onMissed` as a `ThreadListener`'s. */
  subscribeComments: (
    threadId: string,
    onChange: () => void,
    onMissed?: () => void,
  ) => HostSubscription;
}

/** A host in the same app goes by the folder, which a thread that isn't sent yet
 * has too. One far away goes by the thread, or else by the project, whose main
 * checkout it is then: only `GitApi.switchBranch` takes another worktree's
 * `checkoutPath` there. */
export interface HostCheckout {
  threadId: string | null;
  projectRoot: string | null;
  checkoutPath: string | null;
}

/** A checkout's files, to look at. A path is one a call gave: whole from a host
 * in the same app, from the checkout on from one far away. */
export interface FilesApi {
  /** What's in a folder, folders first; null for the checkout itself. */
  listFolder: (
    checkout: HostCheckout,
    path: string | null,
  ) => Promise<DirEntryInfo[]>;
  /** The files whose path has every word of `query` in it: only so many. */
  search: (checkout: HostCheckout, query: string) => Promise<DirEntryInfo[]>;
  /** Null: the checkout isn't in a git repository. */
  getChanges: (checkout: HostCheckout) => Promise<GitStatus | null>;
  /** A file's lines: all of them, or a page from a host that gives one at a
   * time. `at`: that page, or the one with that line on it; else the first.
   * `path` may be one an agent wrote. */
  readText: (
    checkout: HostCheckout,
    path: string,
    at?: { page: number } | { line: number },
  ) => Promise<FileText>;
  /** The whole file, for an image or a PDF. */
  readBytes: (
    checkout: HostCheckout,
    path: string,
    options?: ReadOptions,
  ) => Promise<Uint8Array>;
}

export interface FileText {
  /** As this host gives them. */
  path: string;
  text: string;
  /** From 0. */
  page: number;
  pageCount: number;
  /** The number of the first line here. */
  firstLine: number;
  /** The whole file's. */
  lineCount: number;
  /** A line here was too long for the way here, and is cut. */
  isCut: boolean;
  /** It isn't text: there are no lines. */
  isBinary: boolean;
}

export interface ReadOptions {
  /** An `AbortSignal`: once it's `aborted`, the rest isn't asked for, and it
   * rejects. */
  signal?: { readonly aborted: boolean };
  /** How much is here, from 0 to 1, and how many bytes that's of. */
  onProgress?: (done: number, size: number) => void;
}

/** A checkout's branches and its project's worktrees. Each rejects with git's
 * reason when git won't. */
export interface GitApi {
  /** The checked out one first, then those that were last. Null: the checkout
   * isn't in a git repository, which a host in the same app rejects for. */
  listBranches: (checkout: HostCheckout) => Promise<GitBranch[] | null>;
  /** The main checkout first. Null as `listBranches`. */
  listWorktrees: (checkout: HostCheckout) => Promise<HostWorktree[] | null>;
  /** Checks it out there. `base`: it's a new one, made off that. */
  switchBranch: (
    checkout: HostCheckout,
    branch: string,
    base: string | null,
  ) => Promise<void>;
  /** On `branch`, `base` as `switchBranch`'s. Resolves with its path. */
  createWorktree: (
    checkout: HostCheckout,
    branch: string,
    base: string | null,
  ) => Promise<string>;
  /** Git refuses when there are changes in it that aren't committed, unless
   * `isForced`. */
  deleteWorktree: (
    checkout: HostCheckout,
    path: string,
    isForced: boolean,
  ) => Promise<void>;
  /** Git refuses when it has commits that are nowhere else, unless `isForced`. */
  deleteBranch: (
    checkout: HostCheckout,
    branch: string,
    isForced: boolean,
  ) => Promise<void>;
}

export interface HostWorktree extends GitWorktree {
  /** Of a host far away, which alone knows its folders: the checkout that was
   * asked about. */
  isCurrent?: boolean;
}

export interface HostDiff {
  files: HostDiffFile[];
  /** What a branch is compared with. */
  base: string | null;
  /** Of a host far away: whose comments are on it. Null for a project whose own
   * thread isn't there yet (`BoardApi.openProjectThread`). */
  threadId?: string | null;
}

/** A host far away gives paths from the checkout on. */
export interface HostDiffFile extends GitDiffFile {
  /** Of a host far away, which leaves out the hunks until they're asked for
   * (`getFileDiff`): another once they are. */
  version?: string;
}

export interface HostComment extends ReviewComment {
  /** Of a host far away, whose files the app can't look into: where its lines
   * are now. */
  anchor?: CommentAnchor;
}

/** The host's own preferences, the same from wherever its threads are used. How
 * a screen looks is each device's (`DevicePreferences` for the desktop's). */
export interface PreferencesApi {
  get: () => Promise<HostPreferences>;
  /** What's left out stays. Resolves with them as they are then, and rejects,
   * having changed nothing, when a glob isn't one. */
  set: (patch: Partial<HostPreferences>) => Promise<HostPreferences>;
}

/** Whose message box a draft is in: a thread's, or that of the next thread in a
 * project. Null: the next one without a project. */
export type DraftOf = { threadId: string } | { projectId: string | null };

/** What's written in a message box and isn't sent yet. */
export interface Draft {
  text: string;
  /** They're on the host already. */
  attachments: Attachment[];
}

export interface SavedDraft extends Draft {
  /** Epoch milliseconds. */
  updatedAt: number;
}

/** Drafts, the same in every app. An app shows its own at once and saves it
 * here a little later (`@ai-leash/client/drafts`): the last one written wins. */
export interface DraftsApi {
  /** Null: nothing was written there yet. One that was sent or emptied is there
   * too, with nothing in it. */
  get: (of: DraftOf) => Promise<SavedDraft | null>;
  /** `updatedAt`: when it was written, and later than any the app knows of it.
   * Resolves with the draft that's there then: another one, if that was written
   * later. */
  set: (of: DraftOf, draft: SavedDraft) => Promise<SavedDraft>;
  /** Says when `get` may have something else to say: `updatedAt` is that
   * draft's, also of one the app itself wrote. `onMissed` as a
   * `ThreadListener`'s. */
  subscribe: (
    of: DraftOf,
    onChange: (updatedAt: number) => void,
    onMissed?: () => void,
  ) => HostSubscription;
}
