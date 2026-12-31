// Generated from the Rust shapes in `crates/protocol` by its
// `generated_types_are_current` test.
// Don't edit: change the Rust and run
// `UPDATE_TS_TYPES=1 cargo test generated_types_are_current`.

export type Action = { id: string, name: string, command: string, 
/**
 * The run that goes on, or else the last one. Left out: there was none
 * since AI Leash was started.
 */
run?: ActionRun, 
/**
 * Of all in this checkout it was run last, maybe before a restart.
 */
isLastRun?: boolean, };

export type ActionParams = { checkout: CheckoutRef, actionId: string, };

export type ActionResult = { action: Action, };

export type ActionRun = { 
/**
 * What it says is in the topic `terminal`. Each run has its own.
 */
terminalId: string, status: RunStatus, 
/**
 * Left out while it runs, and when nobody knows.
 */
exitCode?: number, startedAt: number, endedAt?: number, };

export type Actions = { 
/**
 * In the order they were added.
 */
actions: Array<Action>, };

export type ActionsEvent = { "type": "changed", actions: Array<Action>, } | { "type": "unknown" };

/**
 * Fine to say again: there's one comment with an id, and none once it was sent
 * or deleted.
 */
export type AddCommentParams = { threadId: string, 
/**
 * A new UUID.
 */
commentId: string, path: string, 
/**
 * As in `ReviewComment`, as are the next four.
 */
startLine: number, endLine: number, snippet: string, body: string, isRemoved?: boolean, };

export type AddProjectParams = { 
/**
 * The whole path of a folder on the host.
 */
rootPath: string, };

/**
 * What it offers is as it last said: it may never have been asked.
 */
export type Agent = { id: string, 
/**
 * As the user named it.
 */
name: string, 
/**
 * A program of its own, which reads its own instructions.
 */
isExternal?: boolean, 
/**
 * Why it can't be used on this computer, and what to install, for the
 * user.
 */
unavailable?: string, 
/**
 * It's being asked right now.
 */
isLoading?: boolean, 
/**
 * None that are known: the agent itself can still be picked.
 */
models: Array<Choice>, 
/**
 * The one it starts with: the last that was used, or its own default.
 */
defaultModel?: string, 
/**
 * It takes a model by any name, and doesn't list them.
 */
takesAnyModel?: boolean, 
/**
 * Left out: it has none to pick. `mode` too.
 */
effort?: Choices, 
/**
 * Its own modes, which go in the place of AI Leash's permissions.
 */
mode?: Choices, };

/**
 * Whether an agent can be reached right now: its server answers, or its
 * program is there.
 */
export type AgentCheck = { isOk?: boolean, 
/**
 * What was found, for the user. No address or launch command is in it.
 */
message: string, };

export type AgentList = { 
/**
 * Those that are turned on, in the order of the settings.
 */
agents: Array<Agent>, 
/**
 * The id of the one that answers when none is picked. Left out: none can.
 */
defaultAgent?: string, 
/**
 * Every agent that's set up, turned off or not, in the order of the
 * settings, as Settings > Agents lists them, with nothing of how one is
 * set up.
 */
setUp?: Array<ListedAgent>, };

export type AgentParams = { 
/**
 * Its id.
 */
agent: string, };

/**
 * An agent's account, as the agent last said.
 */
export type AgentQuota = { agent: QuotaAgent, 
/**
 * When it said so, in epoch seconds.
 */
asOf: number, 
/**
 * In the agent's order. Never empty: an agent that has nothing to say
 * right now doesn't take back what it said.
 */
pools: Array<QuotaPool>, };

export type AgentRef = { id: string, 
/**
 * As the user named it. Its id, for one that was deleted.
 */
name: string, 
/**
 * A program of its own, which reads its own instructions.
 */
isExternal?: boolean, };

export type AgentSide = { agent: string, model?: string, };

export type AgentsEvent = { "type": "changed", list: AgentList, } | { "type": "unknown" };

export type Amount = { amount: number, 
/**
 * An ISO 4217 currency, `premium_requests`, `ai_credits`, or the agent's
 * own.
 */
unit: string, };

export type AnswerPermissionParams = { 
/**
 * `PermissionRequest.id`.
 */
promptId: string, isApproved: boolean, 
/**
 * Approved from now on, for a request with `can_always_allow`. Left out,
 * it's only this once.
 */
isAlways?: boolean, 
/**
 * What to change, with a plan that isn't approved.
 */
feedback?: string, };

export type AnswerQuestionParams = { 
/**
 * `ElicitationRequest.id`.
 */
promptId: string, answer: QuestionAnswer, };

/**
 * A file with a message.
 */
export type Attachment = { id: string, kind: AttachmentKind, name: string, mime: string, 
/**
 * In bytes.
 */
size: number, 
/**
 * An image's, in pixels.
 */
width?: number, height?: number, 
/**
 * An image that was made smaller to fit.
 */
isDownscaled?: boolean, 
/**
 * A text that only its start was kept of.
 */
isTruncated?: boolean, 
/**
 * Where on the host its copy is. Left out: it has none.
 */
path?: string, 
/**
 * Where on the host the user took it from. Left out for one that's from
 * somewhere else, such as a pasted one.
 */
originalPath?: string, };

export type AttachmentBytesParams = { 
/**
 * An image attachment's, in a thread or a draft.
 */
id: string, 
/**
 * Where the piece begins. Left out: at the start.
 */
offset?: number, };

export type AttachmentKind = "image" | "text" | "file" | "unknown";

/**
 * What an agent left running, or ran, in the background.
 */
export type BackgroundTerminal = { 
/**
 * Its terminal's.
 */
id: string, 
/**
 * The thread that started it, which can be a sub-agent's.
 */
threadId: string, command: string, 
/**
 * What the agent calls it.
 */
title?: string, 
/**
 * The folder it was started in.
 */
cwd: string, status: RunStatus, 
/**
 * Left out while it runs, and when nobody knows.
 */
exitCode?: number, startedAt: number, endedAt?: number, };

export type BackgroundTerminals = { 
/**
 * The latest first. Those that ended stay until there are too many.
 */
terminals: Array<BackgroundTerminal>, };

export type BackgroundTerminalsEvent = { "type": "changed", terminals: Array<BackgroundTerminal>, } | { "type": "unknown" };

export type Board = { 
/**
 * Those of one status in the order of its column. Of the done ones it can
 * be only the latest: `doneCount` has them all.
 */
tasks: Array<BoardTask>, 
/**
 * In their order.
 */
epics: Array<BoardEpic>, doneCount: number, 
/**
 * The project isn't a git repository: its tasks work in its one folder,
 * not each in a worktree.
 */
isSharedCheckout?: boolean, 
/**
 * More tasks are open than go in a message, and these are the ones that
 * are worked on first: the topic `boards` has how many there are.
 */
isCut?: boolean, 
/**
 * Several of its tasks may work in that one folder at once.
 */
parallelMainCheckoutTasks?: boolean, };

/**
 * What a board's tasks can be grouped by.
 */
export type BoardEpic = { id: string, title: string, description?: string, 
/**
 * As CSS writes it, in six digits (`#a855f7`).
 */
color: string, 
/**
 * It isn't offered for tasks any more. Those that have it keep it.
 */
isArchived?: boolean, 
/**
 * How many of its tasks aren't in Done.
 */
openCount?: number, 
/**
 * How many were done, however long ago.
 */
doneCount?: number, droppedCount?: number, 
/**
 * When one of its tasks last changed. Left out: it has none.
 */
lastChangeAt?: number, };

export type BoardEvent = { "type": "changed", board: Board, } | { "type": "unknown" };

export type BoardParams = { projectId: string, 
/**
 * Also the tasks that were done more than 30 days ago.
 */
includeOlderDone?: boolean, };

export type BoardSummaries = { 
/**
 * Of each project that has tasks.
 */
boards: Array<BoardSummary>, };

/**
 * How many tasks each column of a board has.
 */
export type BoardSummary = { projectId: string, backlog: number, todo: number, inProgress: number, review: number, done: number, };

export type BoardTask = { id: string, 
/**
 * What people call it by, as `Task 12`. Only of its project, and never
 * given again.
 */
number: number, 
/**
 * What it's called in place of `Task 12`, on one line and 25 characters at
 * most: what it's called where it came from, or whatever the user wants.
 */
label?: string, title: string, status: TaskStatus, priority: TaskPriority, size?: TaskSize, epicId?: string, 
/**
 * All the threads that are linked to it: those that aren't done first, the
 * last linked of them on top.
 */
threads?: Array<LinkedThread>, 
/**
 * The first of `threads`, unless it's done and the task isn't: then it can
 * be started again.
 */
threadId?: string, createdAt: number, updatedAt: number, startedAt?: number, completedAt?: number, 
/**
 * The issue it's about, on any site: an `http(s)` address.
 */
issueUrl?: string, 
/**
 * The same of its pull request.
 */
pullRequestUrl?: string, 
/**
 * It's in Done without having been done: nobody is going to.
 */
isDropped?: boolean, 
/**
 * Markdown. Only `board.task` has it, and the next: a board leaves both
 * out, whether there are any or not.
 */
description?: string, 
/**
 * What was picked for it. What wasn't is as Settings > Threads has it for
 * tasks.
 */
pick?: ThreadPick, };

export type BoardsEvent = { "type": "changed", boards: Array<BoardSummary>, } | { "type": "unknown" };

export type ChangedFile = { path: string, 
/**
 * A folder with all that's in it.
 */
isDir?: boolean, 
/**
 * Left out: nothing, as git ignores it.
 */
change?: FileChange, isIgnored?: boolean, 
/**
 * Some of the change at least.
 */
isStaged?: boolean, 
/**
 * Where a renamed one was.
 */
origPath?: string, };

export type CheckFinishParams = { taskIds: Array<string>, };

/**
 * A checkout as it is. What's in it is asked for: `files.…`, `review.…`.
 */
export type Checkout = { 
/**
 * Its folder.
 */
path: string, 
/**
 * The branch that's checked out. Left out: none is.
 */
branch?: string, 
/**
 * Then there are no branches, worktrees or changes.
 */
isNotARepository?: boolean, };

/**
 * What was read of the checkout before may not be so any more, here or, for
 * what git says, after either of the two. Nothing comes of the home folder,
 * which is too large to watch.
 */
export type CheckoutEvent = { "type": "files", 
/**
 * The folders they're in, from the checkout on; an empty one is the
 * checkout itself. Left out: it may be any.
 */
folders?: Array<string>, } | { "type": "git", checkout: Checkout, } | { "type": "unknown" };

export type CheckoutPageParams = { checkout: CheckoutRef, 
/**
 * The `nextCursor` of the page before this one. Left out: from the start.
 */
cursor?: string, };

export type CheckoutParams = { checkout: CheckoutRef, };

/**
 * A thread's checkout, or that of a new thread, which has no id yet: a
 * project's main one or one of its worktrees. Nothing at all is the home
 * folder, where a thread without a project runs.
 */
export type CheckoutRef = { 
/**
 * Wherever this thread runs. The rest is ignored then.
 */
threadId?: string, projectId?: string, 
/**
 * One of the project's worktrees, so not without `projectId`. Left out: its
 * main checkout.
 */
worktreePath?: string, };

export type Choice = { value: string, 
/**
 * What the agent calls it.
 */
name: string, description?: string, };

/**
 * What can be picked, and what is.
 */
export type Choices = { 
/**
 * Left out: whatever the agent starts with. It can be one that isn't
 * among the options any more.
 */
value?: string, options: Array<Choice>, };

export type ComposerEvent = { "type": "options", options: ComposerOptions, } | { "type": "queue", queue: Array<QueuedMessage>, } | { "type": "unknown" };

/**
 * Who answers the next message, and what can be picked for it.
 */
export type ComposerOptions = { agent: AgentRef, 
/**
 * Why nothing can be sent as it is, for the user: the agent is turned
 * off, or no model is picked.
 */
blocked?: string, 
/**
 * The one that's picked, or that the agent starts with. Left out: it
 * hasn't said which that is.
 */
model?: string, 
/**
 * What the agent calls it, if it lists it.
 */
modelName?: string, 
/**
 * How much of a thread the model takes, in tokens, if that's known before
 * its first turn.
 */
contextLength?: number, 
/**
 * Left out: the agent has none to pick, or hasn't said yet.
 */
effort?: Choices, 
/**
 * The agent's own modes, which go in the place of `permission`.
 */
mode?: Choices, 
/**
 * Left out: the agent has modes of its own.
 */
permission?: Permission, 
/**
 * The agent's own, besides the app's. Left out: it hasn't said yet, as it
 * only does once it runs (`threads.connect`).
 */
commands?: Array<SlashCommand>, canRetry?: boolean, canCompact?: boolean, 
/**
 * The agent said it doesn't take images.
 */
refusesImages?: boolean, 
/**
 * The agent is starting, and takes what's picked once it has.
 */
isLoading?: boolean, };

/**
 * Whose message box it is: a thread's, or a new one's, which has no id yet.
 */
export type ComposerParams = { 
/**
 * The rest is ignored then: the host has what's picked for it.
 */
threadId?: string, 
/**
 * The new thread's project. Left out: none.
 */
projectId?: string, 
/**
 * What the user picked for the new thread so far. The rest is what new
 * threads start with.
 */
pick?: ThreadPick, 
/**
 * In the place of a new thread's box: who would work on a task, were it
 * started with `pick` (`board.start_task`). The project is ignored then,
 * and there's no queue.
 */
task?: TaskTarget, };

export type ComposerState = { options: ComposerOptions, 
/**
 * What waits for the turn to end, the next to go first.
 */
queue: Array<QueuedMessage>, };

export type ConnectionCheck = { 
/**
 * Left out: it's a program, which isn't asked before it runs.
 */
isReachable?: boolean, };

export type ContextUsage = { promptTokens: number, completionTokens: number, 
/**
 * What there's room for, if the agent says.
 */
contextLength?: number, };

export type CreateActionParams = { checkout: CheckoutRef, 
/**
 * Not empty, nor is the command.
 */
name: string, command: string, };

export type CreateEpicParams = { projectId: string, 
/**
 * Not empty.
 */
title: string, description?: string, 
/**
 * As `BoardEpic` has it. Left out: one that few others have.
 */
color?: string, };

export type CreateFileParams = { checkout: CheckoutRef, 
/**
 * What it goes in. Left out: the checkout itself.
 */
folder?: string, 
/**
 * One that's taken there is refused.
 */
name: string, };

/**
 * It goes to the end of its column.
 */
export type CreateTaskParams = { 
/**
 * The client's own: a new UUID. The same one again is the same task, as it
 * was first made. Left out: a new one each time.
 */
taskId?: string, projectId: string, 
/**
 * Not empty.
 */
title: string, description?: string, 
/**
 * Left out: Todo.
 */
status?: TaskStatus, 
/**
 * Left out: Medium.
 */
priority?: TaskPriority, size?: TaskSize, epicId?: string, pick?: ThreadPick, 
/**
 * `BoardTask.label`. No other task of the project has it.
 */
label?: string, issueUrl?: string, pullRequestUrl?: string, };

export type CreateWorktreeParams = { 
/**
 * Any of the project's.
 */
checkout: CheckoutRef, branch: string, 
/**
 * As in `SwitchBranchParams`.
 */
base?: string, };

export type CreatedFile = { path: string, };

export type CreatedWorktree = { 
/**
 * As in `GitWorktree`.
 */
path: string, };

export type DeleteBranchParams = { checkout: CheckoutRef, branch: string, 
/**
 * With commits that are nowhere else. Without this git refuses when there
 * are any.
 */
isForced?: boolean, };

/**
 * Those that are gone already are fine.
 */
export type DeleteCommentsParams = { threadId: string, commentIds: Array<string>, };

export type DeleteFilesParams = { checkout: CheckoutRef, paths: Array<string>, };

export type DeleteWorktreeParams = { 
/**
 * Any of the project's but this one.
 */
checkout: CheckoutRef, 
/**
 * As in `GitWorktree`.
 */
path: string, 
/**
 * With the changes in it that aren't committed. Without this git refuses
 * when there are any.
 */
isForced?: boolean, };

export type DiscardUploadParams = { 
/**
 * An upload's that's called off, or that of an attachment that won't be
 * sent.
 */
id: string, };

export type DoneCount = { count: number, 
/**
 * Those of them that worked on a board task.
 */
taskCount: number, };

/**
 * One that was sent or emptied is there too, with nothing in it.
 */
export type Draft = { text: string, attachments?: Array<Attachment>, 
/**
 * A new thread's: the worktree it's to have, which is made when it
 * starts (`threads.start`).
 */
newWorktree?: NewWorktree, 
/**
 * When it was written, in epoch milliseconds.
 */
updatedAtMs: number, 
/**
 * `text` is only its beginning, as the rest is too long for this client:
 * writing on from this would lose that.
 */
isCut?: boolean, };

export type DraftEvent = { "type": "changed", draft: Draft, } | { "type": "unknown" };

/**
 * Whose message box: the thread's, or without one that of the project's next
 * thread; without either, that of the next thread without a project.
 */
export type DraftOf = { threadId?: string, projectId?: string, };

export type DraftState = { 
/**
 * Left out: nothing was written there yet.
 */
draft?: Draft, };

export type EarlierScreen = { 
/**
 * Lines with their colours, for a terminal of any size.
 */
text: string, 
/**
 * When the shell they're from ended.
 */
endedAt: number, 
/**
 * Lines from before these are left out.
 */
isCut?: boolean, };

export type EditCommentParams = { threadId: string, commentId: string, body: string, };

export type EditQueuedParams = { threadId: string, messageId: number, text: string, };

/**
 * A form an agent wants filled in. `schema` is the request's `requestedSchema` passed through
 * as-is (it already serializes to the JSON Schema subset the wire format
 * defines), so the frontend types it once (`ElicitationSchema` in
 * `@ai-leash/core/types`) instead of us mirroring every property kind in a
 * second Rust struct.
 */
export type ElicitationRequest = { id: string, threadId: string, 
/**
 * As `PermissionRequest`'s: the thread a sub-agent works for, which is
 * where the user is asked. Left out for any other thread.
 */
ownerThreadId?: string, 
/**
 * Who asks, as the user named the agent in Settings > Agents. Left out
 * when it isn't known.
 */
agentLabel?: string, message: string, schema: unknown, };

/**
 * Where there's nothing to say, either way.
 */
export type Empty = Record<symbol, never>;

export type EpicParams = { epicId: string, };

export type EpicResult = { epic: BoardEpic, };

export type ErrorCode = "invalid_request" | "invalid_params" | "unknown_method" | "unknown_topic" | "not_allowed" | "not_found" | "failed" | "internal" | "unknown";

export type FileBytes = { 
/**
 * In base64. Empty past the file's end.
 */
data: string, 
/**
 * The whole file's, in bytes.
 */
size: number, 
/**
 * As in `FileText`.
 */
version: string, };

/**
 * The most that happened to a file: one that was added and then written again
 * is added.
 */
export type FileChange = "modified" | "added" | "untracked" | "deleted" | "renamed" | "conflicted" | "unknown";

/**
 * What git says of the files.
 */
export type FileChanges = { 
/**
 * By path. Any other is as it was committed.
 */
files: Array<ChangedFile>, 
/**
 * Left out: there are no more.
 */
nextCursor?: string, 
/**
 * Then git says nothing.
 */
isNotARepository?: boolean, };

/**
 * Whether a change is staged. Only of what's uncommitted.
 */
export type FileStaging = "staged" | "unstaged" | "partly" | "unknown";

/**
 * A page of a file's lines. All of them, one after the other, are the file.
 * The host's own window gets it in one.
 */
export type FileText = { path: string, 
/**
 * The lines with their ends, as they are in the file.
 */
text: string, 
/**
 * Which page it is, from 0: the last one, if the file has become shorter.
 */
page: number, pageCount: number, 
/**
 * The number of the first line here, from 1.
 */
firstLine: number, 
/**
 * The whole file's.
 */
lineCount: number, 
/**
 * Another once the file is: then the pages read before are out of date.
 */
version: string, 
/**
 * A line here was too long for a message, and is cut.
 */
isCut?: boolean, 
/**
 * Then there are no lines. An image isn't text either.
 */
isNotText?: boolean, };

export type FindTaskParams = { 
/**
 * An id, or its start as `@task:` has it (six characters or more).
 */
handle: string, };

export type FindThreadParams = { 
/**
 * An id, or its start as `@thread:` has it (six characters or more).
 */
handle: string, };

/**
 * What finishing a task would lose or leave behind, for the user to agree to.
 */
export type FinishConfirmation = { taskId: string, taskNumber: number, taskTitle: string, 
/**
 * `BoardTask.label`.
 */
taskLabel?: string, 
/**
 * Files, as `git status --porcelain` has them.
 */
uncommitted: Array<string>, 
/**
 * `<short hash> <subject>` of each commit that no other branch has.
 */
unmergedCommits: Array<string>, 
/**
 * The threads that are done with it and have something to clean up
 * (`Thread.needsCleanup`). Their agents can be asked to.
 */
threadsToCleanUp?: Array<string>, };

export type FinishTaskParams = { taskId: string, 
/**
 * The done task that it goes before. Left out: at the column's end.
 */
beforeTaskId?: string, 
/**
 * The epic it's in from then on, `null` for none. It stays in its own if
 * it isn't finished after all, or if this is left out.
 */
epicId?: string | null, 
/**
 * The task the user agreed to finish, whatever that loses: this one
 * (`SetDoneResult`).
 */
confirmedTaskId?: string, 
/**
 * It's dropped rather than done: `BoardTask.isDropped`.
 */
isDropped?: boolean, 
/**
 * As in `SetDoneParams`, for the threads that are done with it.
 */
pickedWorktree?: PickedWorktrees, };

export type FinishTasksParams = { taskIds: Array<string>, 
/**
 * Those of them that the user agreed to finish, whatever that loses.
 */
confirmedTaskIds?: Array<string>, 
/**
 * As in `SetDoneParams`, for all the threads that are done with them.
 */
pickedWorktree?: PickedWorktrees, };

export type Folder = { 
/**
 * Folders first, each by name. Git's own isn't there, nor those that hold
 * what was installed or built.
 */
entries: Array<FolderEntry>, 
/**
 * Left out: there are no more.
 */
nextCursor?: string, };

export type FolderEntry = { name: string, isDir?: boolean, 
/**
 * It's neither text nor an image or a PDF: there's nothing to show of it.
 */
cannotOpen?: boolean, };

export type FollowTerminalParams = { terminalId: string, 
/**
 * What the client has of it already: a shell's `screen` is left out when
 * what it said since is all it lacks.
 */
have?: TerminalHeld, };

export type FoundFile = { path: string, 
/**
 * As in `FolderEntry`.
 */
cannotOpen?: boolean, };

export type FoundFiles = { 
/**
 * By path.
 */
files: Array<FoundFile>, 
/**
 * There are more: only so many are looked for, as a query that finds that
 * many is too short to be of use.
 */
isCut?: boolean, };

/**
 * Neither when there's no such task, or more than one.
 */
export type FoundTask = { 
/**
 * With its description and pick, if it has any.
 */
task?: BoardTask, 
/**
 * Whose board it's on.
 */
projectId?: string, };

/**
 * Neither when there's no such thread, or more than one.
 */
export type FoundThread = { thread?: Thread, 
/**
 * It's a sub-agent's, which no list of threads has.
 */
subAgent?: SubAgent, };

export type FoundThreads = { threads: Array<Thread>, 
/**
 * Left out: there are no more.
 */
nextCursor?: string, };

/**
 * The host's message. The types are a topic's own where the host writes one.
 */
export type FromHost = { "type": "response", id: string, result?: unknown, error?: HostError, } | { "type": "event", id: string, state?: unknown, events?: Array<unknown>, error?: HostError, } | { "type": "unknown" };

export type GitBranch = { name: string, 
/**
 * It's checked out in this checkout.
 */
isCurrent?: boolean, };

/**
 * The branches on the computer, not those that are only on a remote.
 */
export type GitBranches = { 
/**
 * The one that's checked out, then those that were last.
 */
branches: Array<GitBranch>, 
/**
 * Left out: there are no more.
 */
nextCursor?: string, 
/**
 * Then there are none.
 */
isNotARepository?: boolean, };

export type GitWorktree = { 
/**
 * Its folder, as `CheckoutRef.worktreePath` takes it.
 */
path: string, 
/**
 * Left out: no branch is checked out there.
 */
branch?: string, 
/**
 * The main checkout, which can't be deleted.
 */
isPrimary?: boolean, 
/**
 * The checkout that was asked about, which can't be either.
 */
isCurrent?: boolean, };

/**
 * Every checkout of the project's.
 */
export type GitWorktrees = { 
/**
 * The main checkout first.
 */
worktrees: Array<GitWorktree>, 
/**
 * Then there are none.
 */
isNotARepository?: boolean, };

export type Handoff = "seeded" | "generating" | "handed_off" | "failed" | "unknown";

/**
 * Why something wasn't done.
 */
export type HostError = { code: ErrorCode, 
/**
 * For the user.
 */
message: string, 
/**
 * What the caller needs to go on from here. Its shape is the method's.
 */
data?: unknown, };

export type HostPreferences = { 
/**
 * What a new side thread starts with. Without an agent the rest goes with
 * whichever answers. Without a permission level it asks first.
 */
sideThreads: ThreadPick, 
/**
 * The same, for a project's own thread.
 */
projectThreads: ThreadPick, 
/**
 * The same, for a task's thread and any other.
 */
taskThreads: ThreadPick, 
/**
 * A thread that hits a usage limit goes on by itself once that resets.
 */
autoResumeOnLimit?: boolean, 
/**
 * What becomes of a worktree that wasn't made for the thread that works
 * there, once that's marked as done. Left out by an older computer, where
 * it stays.
 */
pickedWorktrees?: PickedWorktrees, 
/**
 * What the computer's "Open in IDE" runs.
 */
ideCommand?: string, 
/**
 * Globs of files whose changes the computer doesn't watch for.
 */
watcherExclude?: Array<string>, 
/**
 * The first-run setup was finished, or skipped.
 */
onboardingDone?: boolean, 
/**
 * Only to show: it's chosen on the computer, whatever a phone's access.
 */
sends?: SendsToPhones, };

export type HostRequest = { 
/**
 * The caller's own, for telling the answers apart. They come in any order.
 * A phone that says the same one again, as after it lost its connection,
 * means the same request: it's not done twice.
 */
id: string, method: string, 
/**
 * An object.
 */
params: object, };

export type HostSubscribe = { 
/**
 * The caller's own: what comes of it has it, and `Unsubscribe` ends it.
 */
id: string, topic: string, 
/**
 * An object.
 */
params: object, };

/**
 * Names an item in its thread. Items are in the order of their ids: by
 * `message_id`, then by `part`.
 */
export type ItemId = { messageId: number, part: number, };

export type LastTurn = { 
/**
 * Another for each turn, also one that starts and ends in the same second.
 */
id: number, outcome: TurnOutcome, 
/**
 * In epoch seconds.
 */
endedAt: number, };

/**
 * Both lists are of tasks' ids, on the board of the thread's project. The one
 * that the thread was started for stays linked.
 */
export type LinkTasksParams = { threadId: string, link?: Array<string>, unlink?: Array<string>, };

/**
 * A task as a thread that works on it names it.
 */
export type LinkedTask = { id: string, number: number, 
/**
 * `BoardTask.label`.
 */
label?: string, title: string, };

/**
 * A thread as a task that it works on names it.
 */
export type LinkedThread = { id: string, title?: string, isDone?: boolean, };

export type ListFolderParams = { checkout: CheckoutRef, 
/**
 * Left out: the checkout itself.
 */
path?: string, 
/**
 * The `nextCursor` of the page before this one. Left out: from the start.
 */
cursor?: string, };

/**
 * An agent as Settings > Agents lists it.
 */
export type ListedAgent = { id: string, 
/**
 * As the user named it.
 */
name: string, kind: ListedKind, 
/**
 * It comes with AI Leash.
 */
isBuiltin?: boolean, isTurnedOff?: boolean, 
/**
 * Why it can't be used on this computer, and what to install, for the
 * user.
 */
unavailable?: string, };

export type ListedKind = "acp" | "ollama" | "openai_compatible" | "unknown";

export type MentionableFile = { 
/**
 * From the checkout on, with `/` in it on every system.
 */
path: string, isDir?: boolean, };

export type MentionableFiles = { 
/**
 * The best match first.
 */
files: Array<MentionableFile>, };

export type MentionableFilesParams = { checkout: CheckoutRef, 
/**
 * Part of a path. Empty: whatever there is.
 */
query: string, };

export type MentionableThreads = { 
/**
 * The latest first.
 */
threads: Array<Thread>, };

/**
 * Whose `@` picker it is: a thread's, or a new one's, which has no id yet.
 */
export type MentionableThreadsParams = { threadId?: string, 
/**
 * Without a `threadId`: the new thread's project. Left out: none.
 */
projectId?: string, };

export type ModelParams = { 
/**
 * An agent's id.
 */
agent: string, model: string, };

export type MoveFileParams = { checkout: CheckoutRef, path: string, 
/**
 * Where it goes. Left out: into the checkout itself.
 */
folder?: string, 
/**
 * As in `RenameFileParams`.
 */
confirmedPath?: string, };

export type MoveFileResult = { "type": "moved", 
/**
 * Where it is now.
 */
path: string, } | { "type": "taken", path: string, } | { "type": "unknown" };

export type MoveQueuedParams = { threadId: string, messageId: number, 
/**
 * Its new place, 0 for the next to go.
 */
index: number, };

export type NewWorktree = { branch: string, 
/**
 * `branch` is new, and starts from this one. Left out: there is one
 * already, checked out nowhere.
 */
base?: string, };

export type OpenSideThreadParams = { 
/**
 * The thread it's opened from.
 */
threadId: string, 
/**
 * The client's own: a new UUID, or that of one there is.
 */
sideThreadId: string, };

/**
 * Files agents show the user (their `open_file` tool), as they do. None of
 * them is kept.
 */
export type OpenedFilesEvent = { "type": "opened", 
/**
 * The thread to show it next to: for a sub-agent, the one that
 * started it.
 */
threadId: string, 
/**
 * The whole path. It's in that thread's checkout.
 */
path: string, line?: number, } | { "type": "unknown" };

/**
 * What a thread spent, what its side threads did and what its sub-agents did:
 * three parts that don't overlap. Not what it spent before it was cleared.
 */
export type OwnerUsage = { 
/**
 * Only its own turns.
 */
own?: UsageTotals, 
/**
 * Its side threads' and their sub-agents'.
 */
sideThreads?: UsageTotals, 
/**
 * By the sub-agent's thread id. Only those that reported any, and that
 * are still there.
 */
subAgents?: { [key in string]: UsageTotals }, 
/**
 * All of its sub-agents', those that are gone too.
 */
subAgentTotal?: UsageTotals, };

/**
 * AI Leash's own permission levels, least access first.
 */
export type Permission = "ask_first" | "auto_review" | "full_access" | "unknown";

/**
 * What a permission prompt is about, which decides how its `detail`
 * shows: a shell command, a file change (a unified diff), or anything else
 * an agent asks about (plain text).
 */
export type PermissionKind = "shell" | "edit" | "acp" | "plan" | "site" | "unknown";

/**
 * A tool call waiting on the user.
 */
export type PermissionRequest = { id: string, 
/**
 * Which project (or sub-agent — see `permissionForThread` in
 * `store.ts`) this came from, so the frontend can route the popover to
 * the right `ThreadView` and glow the matching nav panel row instead of
 * showing one global modal for every project at once.
 */
threadId: string, 
/**
 * The top-level thread `thread_id` was spawned by, when it's a
 * sub-agent — a sub-agent has no textarea of its own, so its request is
 * shown above (and glows the nav panel row of) this thread instead.
 * Resolved here, backend-side, because the frontend can't reliably: it
 * only follows the threads that are open.
 */
ownerThreadId: string | null, kind: PermissionKind, title: string, detail: string, 
/**
 * Why the agent wants this, when it said (an ACP tool call's own text
 * next to its command); shown as a muted line under the detail.
 */
reason?: string, 
/**
 * It can be approved for good (`AnswerPermissionParams::is_always`), too.
 */
canAlwaysAllow?: boolean, };

/**
 * What's left out stays as it is, and `null` clears it: it's then what threads
 * start with, else the agent's own.
 */
export type PickParams = { threadId: string, agent?: string, model?: string | null, effort?: string | null, mode?: string | null, permission?: Permission, };

export type PickedWorktrees = "ask" | "remove" | "keep" | "unknown";

export type Plan = { "kind": "items", items: Array<PlanItem>, } | { "kind": "text", text: string, 
/**
 * Left out: one to read, that asks for nothing.
 */
approval?: PlanApproval, } | { "kind": "unknown" };

export type PlanApproval = "pending" | "approved" | "rejected" | "unknown";

export type PlanItem = { text: string, status: PlanItemStatus, };

export type PlanItemStatus = "pending" | "in_progress" | "completed" | "cancelled" | "unknown";

export type PreferencesEvent = { "type": "changed", preferences: HostPreferences, } | { "type": "unknown" };

/**
 * A project: a folder the user added, or one a thread is in.
 */
export type Project = { id: string, 
/**
 * Its folder on the host.
 */
rootPath: string, name: string, lastOpenedAt: number, 
/**
 * The picture its folder uses as its icon, from there on. `projects.icon`
 * has it.
 */
iconPath?: string, 
/**
 * The branch that's checked out there. Left out: none is.
 */
branch?: string, 
/**
 * All of its threads, those too that are done, and its board's own: what
 * goes with it. Left out when none.
 */
threadCount?: number, };

export type ProjectIcon = { 
/**
 * `data:image/…;base64,…`. Left out when it has no icon, or that can't be
 * read.
 */
dataUrl?: string, };

export type ProjectList = { 
/**
 * In the user's order.
 */
projects: Array<Project>, };

export type ProjectParams = { projectId: string, };

export type ProjectResult = { project: Project, };

export type ProjectsEvent = { "type": "changed", projects: Array<Project>, } | { "type": "unknown" };

/**
 * An agent standing still until the user answers.
 */
export type Prompt = { "kind": "permission", request: PermissionRequest, } | { "kind": "question", request: ElicitationRequest, } | { "kind": "unknown" };

export type PromptList = { 
/**
 * Those nobody answered yet, the oldest first.
 */
prompts: Array<Prompt>, };

export type PromptsEvent = { "type": "asked", prompt: Prompt, } | { "type": "resolved", promptId: string, } | { "type": "unknown" };

export type QuestionAnswer = { "action": "accept", 
/**
 * By the schema's property: a text, a number, a yes or no, or a list
 * of texts.
 */
content: { [key in string]: unknown }, } | { "action": "decline" } | { "action": "cancel" } | { "action": "unknown" };

export type QueuedMessage = { id: number, 
/**
 * `SendParams.clientId`. Left out for one from before the host kept it.
 */
clientId?: string, text: string, attachments?: Array<Attachment>, 
/**
 * Why it couldn't be sent, if that was tried.
 */
error?: string, 
/**
 * `text` is only its beginning, as the rest is too long for this client:
 * it can't be edited from this.
 */
isCut?: boolean, };

/**
 * One that waits in a thread's queue. `not_found` once it was sent or
 * removed.
 */
export type QueuedMessageParams = { threadId: string, 
/**
 * `QueuedMessage.id`.
 */
messageId: number, };

/**
 * Its name as it was then: the agent may be gone.
 */
export type QuotaAgent = { id: string, name: string, };

/**
 * One limit. Only what the agent said of it.
 */
export type QuotaMeter = { id: string, label?: string, 
/**
 * Above 100 when it's over the limit.
 */
usedPercent?: number, used?: number, limit?: number, remaining?: number, 
/**
 * Of the last three: a currency (`USD`), or a word (`requests`).
 */
unit?: string, 
/**
 * What it's counted over, as ISO 8601 has it (`PT5H`).
 */
window?: string, 
/**
 * Epoch seconds.
 */
resetsAt?: number, 
/**
 * `ok`, `warning`, `exceeded`, or a word of the agent's own.
 */
status?: string, 
/**
 * One of the agent's main ones, to show where there's little room.
 */
isPrimary?: boolean, };

/**
 * Limits that go together, such as a plan's.
 */
export type QuotaPool = { id: string, label?: string, description?: string, 
/**
 * Where to read more of it.
 */
url?: string, 
/**
 * `available`, `exhausted`, `unavailable`, or a word of the agent's own.
 */
state?: string, meters: Array<QuotaMeter>, };

export type RateLimit = { 
/**
 * The agent's own words.
 */
message: string, 
/**
 * In epoch seconds.
 */
resetsAt: number, 
/**
 * The turn goes on by itself then.
 */
isAutoResuming?: boolean, };

export type ReadBytesParams = { checkout: CheckoutRef, path: string, 
/**
 * Where the piece begins. Left out: at the start.
 */
offset?: number, };

export type ReadTextParams = { checkout: CheckoutRef, path: string, 
/**
 * From 0. Left out: the one with `line` on it, or else the first.
 */
page?: number, 
/**
 * From 1.
 */
line?: number, };

/**
 * A worktree that wasn't made for the threads that work there.
 */
export type RemovableWorktree = { path: string, 
/**
 * Left out: none is checked out there.
 */
branch?: string, };

export type RenameFileParams = { checkout: CheckoutRef, path: string, 
/**
 * Its new one. It stays in its folder.
 */
name: string, 
/**
 * The user agreed that this one, as `MoveFileResult::Taken` has it, makes
 * way for it.
 */
confirmedPath?: string, };

export type RenameProjectParams = { projectId: string, 
/**
 * Not empty.
 */
name: string, };

export type RenameThreadParams = { threadId: string, 
/**
 * Not empty.
 */
title: string, };

export type ReorderProjectsParams = { 
/**
 * The first of them first. One that's left out goes after these.
 */
projectIds: Array<string>, };

export type ResizeTerminalParams = { terminalId: string, cols: number, rows: number, 
/**
 * The client's own name for itself (`TerminalInfo.sized_by`).
 */
viewer?: string, };

/**
 * Where a comment's lines are in the file as it's saved now.
 */
export type ReviewAnchor = { startLine: number, endLine: number, 
/**
 * They're nowhere in it any more.
 */
isOutdated?: boolean, };

export type ReviewComment = { 
/**
 * The client's that left it: a UUID.
 */
id: string, 
/**
 * A whole one if the file isn't in the checkout.
 */
path: string, 
/**
 * Where its lines were when it was left, from 1, the last one included.
 */
startLine: number, endLine: number, 
/**
 * Those lines then. Empty for a phone that may not see what's in the file.
 */
snippet: string, body: string, 
/**
 * It's on lines the change removed: the numbers are the old file's.
 */
isRemoved?: boolean, 
/**
 * `body` is only its beginning, as the rest is too long for this client:
 * it can't be edited from this. All of it is sent to the agent.
 */
isCut?: boolean, 
/**
 * So is `snippet`, which goes first.
 */
isSnippetCut?: boolean, createdAtMs: number, anchor: ReviewAnchor, };

/**
 * The comments that wait to be sent to a thread's agent, on whatever is in the
 * thread's checkout.
 */
export type ReviewComments = { 
/**
 * In the order they were left.
 */
comments: Array<ReviewComment>, };

/**
 * What happens to a thread's comments, or to the files they're on.
 */
export type ReviewCommentsEvent = { "type": "changed", comments: Array<ReviewComment>, } | { "type": "unknown" };

/**
 * A file that changed, without its lines: `review.file` has those.
 */
export type ReviewFile = { path: string, 
/**
 * Where a renamed one was.
 */
origPath?: string, change: FileChange, additions: number, deletions: number, 
/**
 * What git calls binary: it has no lines.
 */
isBinary?: boolean, 
/**
 * It has too many.
 */
isTooLarge?: boolean, staging?: FileStaging, 
/**
 * Another once what changed in it is.
 */
version: string, };

export type ReviewFileParams = { checkout: CheckoutRef, source: ReviewSource, path: string, 
/**
 * `ReviewFile.origPath`, if it has one.
 */
origPath?: string, 
/**
 * `ReviewFile.version`. The host may still have the lines of that one,
 * which saves it asking git.
 */
version?: string, 
/**
 * The `nextCursor` of the page before this one. Left out: from the first
 * line.
 */
cursor?: string, };

export type ReviewFiles = { 
/**
 * By path.
 */
files: Array<ReviewFile>, 
/**
 * Left out: there are no more.
 */
nextCursor?: string, 
/**
 * Of `ReviewSource::Branch`: what it's compared with, as `origin/main`.
 */
base?: string, 
/**
 * Then there's nothing to compare.
 */
isNotARepository?: boolean, };

export type ReviewFilesParams = { checkout: CheckoutRef, source: ReviewSource, 
/**
 * The `nextCursor` of the page before this one. Left out: from the start.
 */
cursor?: string, };

export type ReviewHunk = { 
/**
 * `@@ -a,b +c,d @@`, and what comes after it.
 */
header: string, 
/**
 * Its lines, each after a ` `, `+` or `-`.
 */
text: string, 
/**
 * The page before this one ended in the middle of it: these lines go on
 * from there.
 */
isContinued?: boolean, };

/**
 * What changed in one file.
 */
export type ReviewLines = { 
/**
 * The file the lines are of. With another `version` than the page before
 * this one, that one is out of date.
 */
file: ReviewFile, hunks: Array<ReviewHunk>, 
/**
 * Left out: that was all.
 */
nextCursor?: string, };

/**
 * What the checkout is compared with.
 */
export type ReviewSource = "uncommitted" | "branch" | "unknown";

export type RunCommandParams = { threadId: string, 
/**
 * A shell's. That the user wrote it is all the approval it needs.
 */
command: string, };

export type RunStatus = "running" | "exited" | "stopped" | "unknown";

export type SaveDraftParams = { 
/**
 * As in `DraftOf`, and so the next.
 */
threadId?: string, projectId?: string, text: string, 
/**
 * The ids of files that were uploaded, or attached on the computer. One
 * that's gone is left out.
 */
attachments?: Array<string>, 
/**
 * As in `Draft`. Left out: none is chosen.
 */
newWorktree?: NewWorktree, 
/**
 * When it was written, in epoch milliseconds, and later than any the
 * client knows of it. Later than the computer's clock counts as now.
 */
updatedAtMs: number, };

export type SavedDraft = { 
/**
 * The one that's there now: another, if that was written later.
 */
draft: Draft, };

export type SearchFilesParams = { checkout: CheckoutRef, 
/**
 * Words, which all have to be in the path.
 */
query: string, };

export type SearchThreadsParams = { 
/**
 * Words, which all have to be in a thread's title, the name of its project
 * or its task's ("Task 12"), letters left out or not. None: every thread.
 */
query: string, 
/**
 * The `nextCursor` of the page before this one. Left out: from the start.
 */
cursor?: string, 
/**
 * Which of the threads with those words. Left out: all of them.
 */
filter?: ThreadFilter, };

export type SeesImages = { 
/**
 * Left out: there's no telling.
 */
seesImages?: boolean, };

export type SendParams = { threadId: string, 
/**
 * The client's own: a new UUID. The same one again is the same message.
 */
clientId: string, 
/**
 * `@path` and `@thread:<start of an id>` in it are mentions. With
 * `commentIds` it's what is said besides, if anything.
 */
text: string, 
/**
 * The ids of files that were uploaded, or attached on the computer.
 */
attachments?: Array<string>, 
/**
 * The review comments that go along: the host writes them into the
 * message, before `text`. They're gone once it's sent or queued.
 * `not_found`, and nothing is sent, when one is gone already: somebody else
 * sent it.
 */
commentIds?: Array<string>, };

/**
 * What phones are told besides how the threads are (Settings > Connectivity,
 * "Send to phones").
 */
export type SendsToPhones = { finished?: boolean, failed?: boolean, usageLimit?: boolean, 
/**
 * Permission requests and questions.
 */
prompts?: boolean, };

export type SessionLost = { 
/**
 * Why, in the agent's words.
 */
message: string, };

export type SetDoneParams = { threadId: string, isDone: boolean, 
/**
 * The task the user agreed to finish, whatever that loses
 * (`SetDoneResult`).
 */
confirmedTaskId?: string, 
/**
 * Leaves all of its tasks as they are. Left out: the one it was started
 * for is finished with it.
 */
isOnlyThread?: boolean, 
/**
 * Whether the user agreed to leave what it has to clean up
 * (`Thread.needsCleanup`). Left out: the client is an older one, which
 * can't ask them, and a thread that no task goes with is done anyway.
 */
confirmedCleanup?: boolean, 
/**
 * Whether the user agreed to lose what's only in its worktree, when no
 * task goes with it (`SetDoneResult::LosesWork`). Left out: the client is
 * an older one, which can't ask them, and such a worktree stays.
 */
confirmedLoss?: boolean, 
/**
 * What becomes of a worktree that wasn't made for it. `ask`: what's set
 * (`HostPreferences.pickedWorktrees`), and the client can ask the user
 * (`SetDoneResult::AsksWorktree`). Left out: the client is an older one,
 * which can't, so it stays unless removing is what's set.
 */
pickedWorktree?: PickedWorktrees, };

/**
 * What came of finishing a thread or a task, each of which finishes the
 * other.
 */
export type SetDoneResult = { "outcome": "changed" } | { "outcome": "needs_confirmation", confirmation: FinishConfirmation, } | { "outcome": "needs_cleanup" } | { "outcome": "loses_work", 
/**
 * `FinishConfirmation.uncommitted`.
 */
uncommitted: Array<string>, 
/**
 * `FinishConfirmation.unmergedCommits`.
 */
unmergedCommits: Array<string>, 
/**
 * It has something to clean up, too (`confirmedCleanup`).
 */
needsCleanup: boolean, } | { "outcome": "asks_worktree", worktrees: Array<RemovableWorktree>, } | { "outcome": "unknown" };

export type SetTerminalNameParams = { terminalId: string, 
/**
 * Left out or empty: none, so it's titled by itself.
 */
name?: string, };

export type SetTerminalTitleParams = { terminalId: string, title: string, };

/**
 * What `/` offers.
 */
export type SlashCommand = { 
/**
 * Without the `/`.
 */
name: string, description: string, 
/**
 * What can follow it.
 */
hint?: string, };

/**
 * One turn's total. A unit nobody reported isn't there.
 */
export type SpendRow = { 
/**
 * When the turn ended, in epoch seconds.
 */
at: number, projectId?: string, 
/**
 * Left out, too, once the project is gone.
 */
projectName?: string, taskId?: string, 
/**
 * The agent's id, if that was known.
 */
agent?: string, 
/**
 * What the agent calls itself.
 */
engine?: string, model?: string, costs: Array<UsageAmount>, };

export type StartTaskParams = { taskId: string, 
/**
 * What goes before the task's own `pick`. With an agent, none of that one
 * counts but the permission.
 */
pick?: ThreadPick, };

export type StartTerminalParams = { 
/**
 * The client's own, a new UUID for a new one. One whose shell still runs
 * goes on, and is only sized.
 */
terminalId: string, 
/**
 * The thread it goes away with. Left out: none, or one that isn't made
 * yet.
 */
threadId?: string, 
/**
 * Where the shell starts.
 */
checkout: CheckoutRef, cols: number, rows: number, 
/**
 * Typed at the first prompt of a new one. One that was there before has
 * had it.
 */
input?: string, 
/**
 * The client's own name for itself (`TerminalInfo.sized_by`).
 */
viewer?: string, };

export type StartTerminalResult = { 
/**
 * Its shell ran already.
 */
isResumed?: boolean, };

/**
 * A new thread, with what's first said in it.
 */
export type StartThreadParams = { 
/**
 * The client's own: a new UUID. The same one again is the same thread.
 */
threadId: string, 
/**
 * Left out: in no project.
 */
projectId?: string, 
/**
 * One of the project's worktrees. Without it and `newWorktree`: its main
 * checkout.
 */
worktreePath?: string, newWorktree?: NewWorktree, 
/**
 * The rest is what new threads start with.
 */
pick?: ThreadPick, 
/**
 * As `SendParams` has it, and so the next two.
 */
clientId?: string, text?: string, attachments?: Array<string>, 
/**
 * To run in place of a message (`RunCommandParams`).
 */
command?: string, };

/**
 * A file comes in pieces, one after the other, since a message only holds so
 * much.
 */
export type StartUploadParams = { name: string, 
/**
 * All of it, in bytes.
 */
size: number, };

/**
 * A sub-agent that a call started. It has a thread of its own, to be
 * followed like any other.
 */
export type StartedSubAgent = { threadId: string, description: string, };

export type StartedUpload = { uploadId: string, };

/**
 * What an agent is given at the start of a thread.
 */
export type StartingContext = { 
/**
 * `Global AGENTS.md` if there's one, then those of the checkout.
 */
agentsMd: Array<string>, hasGlobalMemory?: boolean, hasProjectMemory?: boolean, skillCount: number, actionCount: number, };

export type SubAgent = { 
/**
 * Its own thread's id.
 */
id: string, 
/**
 * The thread that started it.
 */
ownerThreadId: string, description: string, state: SubAgentStatus, model: string, effort?: string, startedAt: number, finishedAt?: number, 
/**
 * When the usage limit it stopped at resets, while it waits for that.
 */
limitResetsAt?: number, 
/**
 * Where it works, when that's another checkout than its owner's.
 */
worktree?: GitWorktree, };

export type SubAgentList = { 
/**
 * The latest first.
 */
subAgents: Array<SubAgent>, };

export type SubAgentStatus = "running" | "finished" | "failed" | "unknown";

export type SubAgentsEvent = { "type": "changed", subAgents: Array<SubAgent>, } | { "type": "unknown" };

export type SwitchBranchParams = { checkout: CheckoutRef, branch: string, 
/**
 * The branch is new, and made off this one. Left out: it's there already.
 */
base?: string, };

/**
 * Neither of the two: the project's main checkout.
 */
export type SwitchWorktreeParams = { threadId: string, 
/**
 * One of the project's worktrees, as in `GitWorktree`.
 */
worktreePath?: string, 
/**
 * One that's made for it, at once.
 */
newWorktree?: NewWorktree, };

/**
 * A terminal, a Browser tab or a task a message mentions.
 */
export type TabMention = { 
/**
 * As the message has it, after `@terminal:`, `@browser:` or `@task:`.
 */
handle: string, 
/**
 * What it was called when the message was sent.
 */
title: string, };

export type TaskNotice = "started" | "taken_over" | "handed_back" | "unknown";

/**
 * `not_found` once it was deleted.
 */
export type TaskParams = { taskId: string, };

export type TaskPriority = "urgent" | "high" | "medium" | "low" | "unknown";

export type TaskResult = { 
/**
 * With its description and pick, if it has any.
 */
task: BoardTask, };

export type TaskSize = "xs" | "s" | "m" | "l" | "xl" | "unknown";

export type TaskStatus = "backlog" | "todo" | "in_progress" | "review" | "done" | "unknown";

/**
 * The task that `ComposerParams` asks about, on the board or still being
 * written.
 */
export type TaskTarget = { 
/**
 * Its size, which sets the effort of the app's own agent where none is
 * picked.
 */
size?: TaskSize, 
/**
 * What's picked for it (`BoardTask.pick`). The rest is as Settings >
 * Threads has it for tasks.
 */
pick?: ThreadPick, };

/**
 * One of the user's shells, whoever opened it. It runs, or ran and can be
 * started again below what it showed.
 */
export type TerminalEntry = { terminalId: string, 
/**
 * The thread it goes away with.
 */
threadId?: string, 
/**
 * The name of the phone it was opened on. Left out: the computer's own.
 */
openedOn?: string, 
/**
 * The rest is as in `TerminalInfo`, and `title` as last saved.
 */
status: RunStatus, name?: string, number?: number, title?: string, osc?: string, isBusy?: boolean, program?: string, cwd?: string, };

export type TerminalEvent = { "type": "output", output: TerminalOutput, } | { "type": "info", info: TerminalInfo, } | { "type": "unknown" };

/**
 * Where a client is in what a terminal says.
 */
export type TerminalHeld = { 
/**
 * `TerminalInfo.run_id` of what it follows.
 */
runId: string, 
/**
 * `TerminalOutput.offset` just past the last byte it has.
 */
offset: number, };

/**
 * How a terminal is, all of it each time.
 */
export type TerminalInfo = { 
/**
 * What was started in it. Left out: a shell, for the user to type in.
 */
command?: string, 
/**
 * A shell's, as last saved (`terminals.set_title`).
 */
title?: string, status: RunStatus, exitCode?: number, 
/**
 * Another than before: something was started in it anew, which has said
 * nothing yet of what a client has.
 */
runId: string, startedAt: number, 
/**
 * Its size, as whoever set it last has it.
 */
cols: number, rows: number, 
/**
 * Something the shell started runs in it now.
 */
isBusy?: boolean, 
/**
 * The command line of that, where the system tells.
 */
program?: string, 
/**
 * The folder the shell is in, with `~` for the home folder. As above.
 */
cwd?: string, 
/**
 * A shell's, as the user named it (`terminals.set_name`).
 */
name?: string, 
/**
 * A shell's: the N of "Terminal N", among its checkout's.
 */
number?: number, 
/**
 * The title a program in a shell set (OSC 0 or 2), if one did.
 */
osc?: string, 
/**
 * The `viewer` whose size it has: that of whoever typed in it or opened it
 * last.
 */
sizedBy?: string, };

export type TerminalList = { 
/**
 * The first opened first.
 */
terminals: Array<TerminalEntry>, };

export type TerminalListEvent = { "type": "changed", terminals: Array<TerminalEntry>, } | { "type": "unknown" };

/**
 * A piece of what a terminal said.
 */
export type TerminalOutput = { 
/**
 * How many bytes it had said before these. More than a client has: what's
 * between was too much to keep. Fewer: it has the first of these already.
 */
offset: number, 
/**
 * The bytes as they came, in base64. They can end within a character.
 */
data: string, };

export type TerminalParams = { terminalId: string, };

export type TerminalState = { info: TerminalInfo, 
/**
 * What was in a shell's terminal before AI Leash was last started, to show
 * before the rest.
 */
earlier?: EarlierScreen, 
/**
 * The last of what it said. Empty beside a `screen`, where `offset` is how
 * many bytes that shows.
 */
output: TerminalOutput, 
/**
 * A shell's: all it shows, with its scrollback, as escape sequences for a
 * terminal of `info.cols` by `info.rows`. To be written into an empty one.
 */
screen?: string, };

/**
 * Which shells.
 */
export type TerminalsParams = { 
/**
 * Those started in this checkout's folder. Left out: all there are.
 */
checkout?: CheckoutRef, };

/**
 * A thread as the lists show it.
 */
export type Thread = { id: string, 
/**
 * Left out until it has one: its first message gives it that.
 */
title?: string, 
/**
 * Left out: it's in no project, and runs in `ThreadList.homePath`.
 */
projectId?: string, 
/**
 * It's its project's own thread, which the board shows.
 */
isBoard?: boolean, 
/**
 * It's a side thread of this one, and goes with it.
 */
mainThreadId?: string, isDone?: boolean, 
/**
 * The worktree it runs in. Left out: its project's main checkout, as when
 * the worktree is gone.
 */
worktreePath?: string, 
/**
 * The branch that's checked out in its worktree. Left out: none is, or it
 * runs in the main checkout, whose branch is `Project.branch`.
 */
branch?: string, 
/**
 * The board task it works on.
 */
taskId?: string, taskNumber?: number, 
/**
 * All the board tasks it works on, that one among them. Left out: none.
 */
linkedTasks?: Array<LinkedTask>, 
/**
 * It left something behind that has yet to be reverted or removed.
 */
needsCleanup?: boolean, 
/**
 * What was picked for it. Left out when nothing was.
 */
pick?: ThreadPick, state: ThreadStatus, 
/**
 * What it, or a sub-agent of its, needs the user for before it goes on.
 */
waitingFor?: WaitingFor, 
/**
 * Its turn's start, while one runs.
 */
runningSince?: number, 
/**
 * When the agent began its last reply. Unlike `updatedAt` it doesn't
 * move with the user's own messages.
 */
lastReplyAt?: number, 
/**
 * What the lists are ordered by, the latest first.
 */
updatedAt: number, 
/**
 * What runs under it, also while no turn of its own does. Left out when
 * nothing.
 */
runningSubAgents?: number, 
/**
 * Background terminals, its sub-agents' included.
 */
runningTerminals?: number, };

/**
 * Something that went wrong, for the user. It ended the last turn, or keeps one
 * from starting (an agent that can't be started), until a turn starts.
 */
export type ThreadError = { 
/**
 * Another each time, also when the same goes wrong again. A later one's is
 * higher.
 */
id: number, message: string, 
/**
 * The thread goes on all the same, without what this is about (a model
 * that couldn't be set). It's there for the turn it's from.
 */
isNotice?: boolean, };

export type ThreadEvent = { "type": "item", item: ThreadItem, } | { "type": "text", itemId: ItemId, 
/**
 * Where it goes: how long the text was, in UTF-16 units. What's
 * there already is the same. With more missing than that, the
 * reader has to start over.
 */
at: number, text: string, } | { "type": "output", itemId: ItemId, output: string, } | { "type": "info", info: ThreadInfo, } | { "type": "unknown" };

/**
 * Which threads a list is to have. Each key that's set narrows it further.
 */
export type ThreadFilter = { 
/**
 * Those in any of these states.
 */
status?: Array<ThreadStatus>, 
/**
 * Those that are done, or those that aren't.
 */
isDone?: boolean, 
/**
 * Those of this project.
 */
projectId?: string, };

/**
 * What there is to say of a thread beside what's in it. Always all of it:
 * what's left out isn't so (any more).
 */
export type ThreadInfo = { 
/**
 * A turn runs since then, in epoch seconds.
 */
runningSince?: number, 
/**
 * The turn that runs is the agent's own doing: nobody waits for it.
 */
isAutonomous?: boolean, 
/**
 * The one that ended last, since the host started.
 */
lastTurn?: LastTurn, 
/**
 * What went wrong and isn't over, the oldest first.
 */
errors?: Array<ThreadError>, 
/**
 * How full the thread's context is, once the agent has said.
 */
usage?: ContextUsage, 
/**
 * The usage limit it waits on.
 */
rateLimit?: RateLimit, 
/**
 * The agent couldn't pick up its session of before.
 */
sessionLost?: SessionLost, 
/**
 * The agent that's connected doesn't know what's in the thread so far.
 */
isHistoryHidden?: boolean, 
/**
 * What the native agent was told before the thread, as of its last turn.
 */
systemPrompt?: string, 
/**
 * Its texts (the system prompt, an error) are only their start, as an
 * item's can be.
 */
isCut?: boolean, };

/**
 * One thing in a thread.
 */
export type ThreadItem = { id: ItemId, 
/**
 * When, in epoch seconds.
 */
at: number, 
/**
 * Its texts are only their start: all of it was too much for a message.
 * No `text` events come for it.
 */
isCut?: boolean, } & ({ "type": "user", text: string, attachments?: Array<Attachment>, 
/**
 * The files and folders it mentions (`@path`).
 */
files?: Array<string>, 
/**
 * The threads it mentions (`@thread:<start of the id>`), whole.
 */
threads?: Array<string>, 
/**
 * The terminals it mentions (`@terminal:<handle>`).
 */
terminals?: Array<TabMention>, 
/**
 * The Browser tabs it mentions (`@browser:<handle>`).
 */
browsers?: Array<TabMention>, 
/**
 * The tasks it mentions (`@task:<start of the id>`).
 */
tasks?: Array<TabMention>, 
/**
 * The thread it came from. Left out: the user wrote it.
 */
fromThreadId?: string, 
/**
 * What its sender calls it, who may show it already.
 */
clientId?: string, 
/**
 * What the turn added up to, and how long it took: both once it's
 * over. They're here, not on its reply, because this is short: it's
 * told again for them.
 */
report?: TurnReport, turnSeconds?: number, } | { "type": "turn_start", report?: TurnReport, turnSeconds?: number, } | { "type": "reply", text: string, attachments?: Array<Attachment>, } | { "type": "thinking", text: string, } | { "type": "tool", call: ToolCall, 
/**
 * Left out: it runs, or never finished. One that starts with
 * `Error:` is a failure.
 */
result?: string, 
/**
 * All it has said so far, while it runs.
 */
output?: string, 
/**
 * The sub-agents it started.
 */
subAgents?: Array<StartedSubAgent>, } | { "type": "note", text: string, fromThreadId?: string, 
/**
 * What the note says happened to that thread's task. Only in threads
 * from before this went away.
 */
notice?: TaskNotice, } | { "type": "status", text: string, } | { "type": "plan", planId: string, 
/**
 * Left out: it's gone. There's nothing to show then, but what an
 * earlier item said of the plan is over.
 */
plan?: Plan, } | { "type": "compaction", summary?: string, } | { "type": "agent_switch", from: AgentSide, to: AgentSide, 
/**
 * How the new one got the thread so far, once that's known.
 */
handoff?: Handoff, 
/**
 * What the one before wrote for it.
 */
note?: string, 
/**
 * Why there's no such note.
 */
error?: string, } | { "type": "unknown" });

export type ThreadList = { 
/**
 * From the start: every thread that isn't done, side threads too, then
 * the first page of those that are, each the latest first. With a
 * cursor: the page after it.
 */
threads: Array<Thread>, 
/**
 * For the page after this one. Left out when that was the last.
 */
nextCursor?: string, 
/**
 * All that are done, on whichever page, whatever was filtered for.
 */
done: DoneCount, 
/**
 * Where a thread without a project runs, on the host.
 */
homePath: string, };

export type ThreadListParams = { 
/**
 * A list's `nextCursor`. Left out: from the start.
 */
cursor?: string, 
/**
 * Left out: all of them. The pages after a list's first need the same one.
 */
filter?: ThreadFilter, };

export type ThreadPage = { 
/**
 * The oldest first.
 */
items: Array<ThreadItem>, 
/**
 * For the page before this one. Left out: this is the thread's start.
 */
nextCursor?: string, };

export type ThreadPageParams = { threadId: string, 
/**
 * The `nextCursor` of the items after these.
 */
cursor: string, };

export type ThreadParams = { threadId: string, };

/**
 * Who answers a thread, and how. What's left out was never picked.
 */
export type ThreadPick = { 
/**
 * `BackendConfig.id`. The model, effort and mode are this agent's.
 */
agent?: string, model?: string, effort?: string, 
/**
 * The agent's own mode, if it has modes.
 */
mode?: string, permission?: Permission, };

/**
 * To a `ThreadPick`: `null` takes away what's there. With another agent, so does
 * leaving out the model, effort or mode, as in `threads.pick`.
 */
export type ThreadPickPatch = { agent?: string | null, model?: string | null, effort?: string | null, mode?: string | null, 
/**
 * There's always one: "ask first" is what it is without.
 */
permission?: Permission, };

export type ThreadResult = { thread: Thread, };

/**
 * A thread as it is: its latest items, and what follows from the rest.
 * Empty for a thread nothing is saved of yet.
 */
export type ThreadSnapshot = { 
/**
 * The oldest first.
 */
items: Array<ThreadItem>, 
/**
 * For the items before these (`threads.page`). Left out: that's all.
 */
nextCursor?: string, 
/**
 * The agent's plans that still hold, of the items before these. They
 * come with their page, too.
 */
plans?: Array<ThreadItem>, info: ThreadInfo, };

export type ThreadStatus = "idle" | "running" | "finished" | "failed" | "rate_limited" | "unknown";

export type ThreadsEvent = { "type": "changed", thread: Thread, } | { "type": "removed", threadId: string, } | { "type": "done", done: DoneCount, } | { "type": "unknown" };

/**
 * A caller's message.
 */
export type ToHost = { "type": "request" } & HostRequest | { "type": "subscribe" } & HostSubscribe | { "type": "unsubscribe", id: string, } | { "type": "unknown" };

/**
 * Token counts by dimension, as ACP counts them: `input` includes the
 * cached tokens and `output` the reasoning ones. A dimension nobody
 * reported is left out, never zero.
 */
export type TokenCounts = { input?: number, output?: number, reasoning?: number, cacheRead?: number, cacheWrite?: number, };

export type ToolCall = { 
/**
 * The agent's own id for it. Older threads have some without.
 */
callId?: string, 
/**
 * A tool's name, or the agent's own title for the call.
 */
name: string, arguments: unknown, 
/**
 * ACP's tool kind (`read`, `edit`, `execute`, …), of an agent that says.
 */
kind?: string, 
/**
 * The files it's about.
 */
locations?: Array<string>, 
/**
 * What it changed, as a git patch of every file, once it's done. Left
 * out: it isn't known, or the call changes no files.
 */
diff?: string, };

/**
 * The model that replied.
 */
export type TurnModel = { id: string, name?: string, 
/**
 * Who served it.
 */
provider?: string, agent?: string, effort?: string, 
/**
 * Left out: the agent chose the effort.
 */
pickedEffort?: string, 
/**
 * The agent chose the model.
 */
isAuto?: boolean, };

export type TurnOutcome = "done" | "failed" | "stopped" | "unknown";

/**
 * What a turn added up to, of what the agent reports.
 */
export type TurnReport = { 
/**
 * Each in its own unit, never added up.
 */
costs?: Array<Amount>, 
/**
 * Left out when nothing counted them.
 */
permissionDenials?: number, 
/**
 * How often the agent compacted the thread. Left out: it didn't.
 */
compactions?: number, model?: TurnModel, };

/**
 * Those that can't be finished without the user agreeing to lose this.
 */
export type UnfinishedTasks = { confirmations: Array<FinishConfirmation>, 
/**
 * None was finished: the user has to say first whether these are removed
 * (`SetDoneResult::AsksWorktree`). Not when it's only checked.
 */
worktrees?: Array<RemovableWorktree>, };

/**
 * What's left out stays as it is.
 */
export type UpdateActionParams = { checkout: CheckoutRef, actionId: string, name?: string, command?: string, };

/**
 * What's left out stays as it is.
 */
export type UpdateBoardParams = { projectId: string, 
/**
 * `Board.parallelMainCheckoutTasks`.
 */
parallelMainCheckoutTasks?: boolean, };

/**
 * What's left out stays as it is, and `null` clears it.
 */
export type UpdateEpicParams = { epicId: string, 
/**
 * Not empty.
 */
title?: string, description?: string | null, color?: string, isArchived?: boolean, };

/**
 * What's left out stays.
 */
export type UpdatePreferencesParams = { sideThreads?: ThreadPickPatch, projectThreads?: ThreadPickPatch, taskThreads?: ThreadPickPatch, autoResumeOnLimit?: boolean, pickedWorktrees?: PickedWorktrees, 
/**
 * Kept as it's typed. Blank: none.
 */
ideCommand?: string, 
/**
 * All of them. One that's no glob refuses the whole change.
 */
watcherExclude?: Array<string>, onboardingDone?: boolean, };

/**
 * What's left out stays as it is, and `null` clears it. All of it is changed,
 * or nothing.
 */
export type UpdateTaskParams = { taskId: string, 
/**
 * Not empty.
 */
title?: string, description?: string | null, 
/**
 * Not Done, unless it is already: `board.finish_task` does that.
 */
status?: TaskStatus, 
/**
 * The task of the same column that it goes before. `null`: at its end,
 * which is also where it goes in another column if this is left out.
 */
beforeTaskId?: string | null, priority?: TaskPriority, size?: TaskSize | null, epicId?: string | null, 
/**
 * All that's picked for it.
 */
pick?: ThreadPick, 
/**
 * `null`: it's called by its number.
 */
label?: string | null, issueUrl?: string | null, pullRequestUrl?: string | null, };

export type UploadParams = { uploadId: string, };

export type UploadPieceParams = { uploadId: string, 
/**
 * How many bytes came before it. A piece that's there already is fine: an
 * answer can get lost.
 */
offset: number, 
/**
 * In base64, with its padding.
 */
data: string, };

/**
 * It's on the computer now, for `SendParams.attachments`.
 */
export type UploadedFile = { attachment: Attachment, };

/**
 * An amount in one unit. Amounts in different units are never added up:
 * `unit` is an ISO 4217 currency code (an agent's `usage_update.cost`, or
 * a vendor's estimate in USD), another unit an agent's cost names, or one
 * of ours: `premium_requests`, `ai_credits`.
 */
export type UsageAmount = { amount: number, unit: string, };

export type UsageEvent = { "type": "quota", quota: AgentQuota, } | { "type": "spent", threadId: string, } | { "type": "unknown" };

export type UsageReport = { 
/**
 * Every turn that ended in that time, the oldest first, whether or not its
 * thread is still there.
 */
turns: Array<SpendRow>, 
/**
 * Left out: there are no more.
 */
nextCursor?: string, };

export type UsageReportParams = { 
/**
 * Epoch seconds.
 */
from: number, 
/**
 * Epoch seconds: what's from then on isn't in it.
 */
to: number, 
/**
 * The `nextCursor` of the page before this one. Left out: from the start.
 */
cursor?: string, };

/**
 * What the agents' accounts have used of their limits.
 */
export type UsageState = { 
/**
 * By the agent's name. Only of those that ever said.
 */
quotas: Array<AgentQuota>, };

/**
 * Turns added up, each dimension and unit on its own.
 */
export type UsageTotals = { tokens: TokenCounts, costs: Array<UsageAmount>, 
/**
 * How many turns reported anything.
 */
turns: number, };

/**
 * The kind of prompt that's open. The topic `prompts` has what it says.
 */
export type WaitingFor = "permission" | "question" | "unknown";

export type WriteFileParams = { checkout: CheckoutRef, path: string, 
/**
 * All that's in it from then on.
 */
text: string, 
/**
 * The one `text` was made from: `FileText.version`, or what the last save
 * answered. Left out: whatever is there is written over.
 */
version?: string, };

export type WriteFileResult = { "type": "written", 
/**
 * The file's from now on.
 */
version: string, } | { "type": "changed", 
/**
 * Left out: it's gone. Then ask again without.
 */
version?: string, } | { "type": "unknown" };

export type WriteTerminalParams = { terminalId: string, 
/**
 * As the keys were typed. Wait for the answer before what's typed next, or
 * that may come first.
 */
text: string, };

export type HostMethods = {
  /**
   * The projects, in the user's order. The topic `projects` has the same,
   * and tells when it changes.
   */
  "projects.list": { params: Empty; result: ProjectList };
  /**
   * Adds a folder as the last project. One that's there already stays where
   * it is.
   */
  "projects.add": { params: AddProjectParams; result: ProjectResult };
  /**
   * The user went to it: it's now the one opened last.
   */
  "projects.open": { params: ProjectParams; result: Empty };
  /**
   * Names it. Its folder keeps its own name.
   */
  "projects.rename": { params: RenameProjectParams; result: Empty };
  /**
   * Puts the projects in this order.
   */
  "projects.reorder": { params: ReorderProjectsParams; result: Empty };
  /**
   * Takes it out of the app, with its board and all of its threads. Its
   * folder stays.
   */
  "projects.remove": { params: ProjectParams; result: Empty };
  /**
   * The picture its folder uses as its icon (`iconPath`).
   */
  "projects.icon": { params: ProjectParams; result: ProjectIcon };
  /**
   * The threads that aren't done and the first page of those that are, or
   * the next page of these. The topic `threads` has the same, but for the
   * later pages, and tells when any thread changes, on a page or not.
   */
  "threads.list": { params: ThreadListParams; result: ThreadList };
  /**
   * One thread by its id or how that starts, also one no list has: a
   * sub-agent's.
   */
  "threads.find": { params: FindThreadParams; result: FoundThread };
  /**
   * Those of a list, done ones too, that have the words that are searched
   * for, the latest first.
   */
  "threads.search": { params: SearchThreadsParams; result: FoundThreads };
  /**
   * The items before the ones a client has. Those it has don't change by
   * it: the topic `thread` tells of these, too, once they do.
   */
  "threads.page": { params: ThreadPageParams; result: ThreadPage };
  /**
   * Makes a thread, in the checkout it keeps, and sends its first message or
   * runs its first command. When that can't be done, nothing is left of it.
   */
  "threads.start": { params: StartThreadParams; result: ThreadResult };
  /**
   * Opens a side thread, a new one or one there is, in the checkout of the
   * thread it's opened from. A new one starts with that thread's agent,
   * unless side threads have one of their own.
   */
  "threads.open_side": { params: OpenSideThreadParams; result: ThreadResult };
  /**
   * Picks who answers a thread, and how, from its next message on. An agent
   * that runs already hears of it at once.
   */
  "threads.pick": { params: PickParams; result: Empty };
  /**
   * Names it.
   */
  "threads.rename": { params: RenameThreadParams; result: Empty };
  /**
   * Marks a thread as done, and finishes the task it works on, or takes it
   * up again.
   */
  "threads.set_done": { params: SetDoneParams; result: SetDoneResult };
  /**
   * Says which of its project's tasks a thread works on.
   */
  "threads.link_tasks": { params: LinkTasksParams; result: Empty };
  /**
   * Has a thread work in another of its project's checkouts from its next
   * message on, its side threads with it. What isn't committed stays where
   * it is. Not while a turn runs, and not for a thread that works where
   * another does, or its project's own.
   */
  "threads.switch_worktree": { params: SwitchWorktreeParams; result: Empty };
  /**
   * Deletes a thread with its side threads and sub-agents, whatever runs.
   * A sub-agent's own only once it has finished.
   */
  "threads.delete": { params: ThreadParams; result: Empty };
  /**
   * Sends a message, with what's picked for the thread: at once, or behind
   * the turn that runs. One that can't be sent after all is in the queue,
   * with why.
   */
  "threads.send": { params: SendParams; result: Empty };
  /**
   * Stops the turn that runs. What's queued stays there.
   */
  "threads.stop": { params: ThreadParams; result: Empty };
  /**
   * Has the last message answered anew (`ComposerOptions.canRetry`).
   */
  "threads.retry": { params: ThreadParams; result: Empty };
  /**
   * Runs a command in the thread's folder, and answers once it's over. The
   * thread has its output then, for the agent too. Not while a turn runs.
   */
  "threads.run_command": { params: RunCommandParams; result: Empty };
  /**
   * Empties the thread, for its agent too. Not while a turn runs.
   */
  "threads.clear": { params: ThreadParams; result: Empty };
  /**
   * Has all that was said summed up, and goes on from that
   * (`ComposerOptions.canCompact`). Not while a turn runs.
   */
  "threads.compact": { params: ThreadParams; result: Empty };
  /**
   * Starts the thread's agent, if it isn't running: only then does it say
   * which commands it has. One that lost its session starts a new one.
   */
  "threads.connect": { params: ThreadParams; result: Empty };
  /**
   * Changes the text of a message that waits.
   */
  "queue.edit": { params: EditQueuedParams; result: Empty };
  /**
   * Takes it out of the queue. It isn't sent.
   */
  "queue.remove": { params: QueuedMessageParams; result: Empty };
  /**
   * Puts it at another place in the queue.
   */
  "queue.move": { params: MoveQueuedParams; result: Empty };
  /**
   * Sends it next, and stops the turn that runs for it.
   */
  "queue.send_now": { params: QueuedMessageParams; result: Empty };
  /**
   * The threads the `@` picker offers: those of the same project, and its
   * own side threads.
   */
  "composer.mentionable_threads": { params: MentionableThreadsParams; result: MentionableThreads };
  /**
   * The files and folders the `@` picker offers.
   */
  "composer.mentionable_files": { params: MentionableFilesParams; result: MentionableFiles };
  /**
   * What the agent is given at the start of a thread there.
   */
  "composer.starting_context": { params: CheckoutRef; result: StartingContext };
  /**
   * Begins to send a file, to go with a message.
   */
  "uploads.start": { params: StartUploadParams; result: StartedUpload };
  /**
   * The next piece of it.
   */
  "uploads.piece": { params: UploadPieceParams; result: Empty };
  /**
   * That was all of it.
   */
  "uploads.finish": { params: UploadParams; result: UploadedFile };
  /**
   * It won't be sent, whether it's all there or not.
   */
  "uploads.discard": { params: DiscardUploadParams; result: Empty };
  /**
   * A piece of an image that's attached to a message, for a client on
   * another computer to show it.
   */
  "attachments.bytes": { params: AttachmentBytesParams; result: FileBytes };
  /**
   * Lets an agent do what it asks for, or not. `not_found` once somebody
   * else has answered.
   */
  "prompts.answer_permission": { params: AnswerPermissionParams; result: Empty };
  /**
   * Answers the form of an agent. `not_found` as above.
   */
  "prompts.answer_question": { params: AnswerQuestionParams; result: Empty };
  /**
   * Asks the agents that can say it which models they have now. The topic
   * `agents` tells what's new.
   */
  "agents.refresh_models": { params: Empty; result: Empty };
  /**
   * Whether a model takes images.
   */
  "agents.sees_images": { params: ModelParams; result: SeesImages };
  /**
   * Whether the server that has an agent's models answers. It says nothing
   * of the API key.
   */
  "agents.check_connection": { params: AgentParams; result: ConnectionCheck };
  /**
   * The check the user starts on an agent's page: its server is asked, or
   * its program looked for, and what was found is said in words.
   */
  "agents.check": { params: AgentParams; result: AgentCheck };
  /**
   * Looks again whether the agents that come with AI Leash can be used on
   * this computer. The topic `agents` tells what's new.
   */
  "agents.check_installed": { params: Empty; result: Empty };
  /**
   * Has an agent answer when none is picked. What Settings > Threads has
   * for that case, like an effort, was for the one before, and is cleared.
   */
  "agents.set_default": { params: AgentParams; result: Empty };
  /**
   * One task, with what the topic `board` leaves out of it.
   */
  "board.task": { params: TaskParams; result: TaskResult };
  /**
   * One task of any project, by its id or how that starts, as a message
   * mentions it.
   */
  "board.find_task": { params: FindTaskParams; result: FoundTask };
  /**
   * Adds a task. It isn't started by that.
   */
  "board.create_task": { params: CreateTaskParams; result: TaskResult };
  /**
   * Changes a task, its place too.
   */
  "board.update_task": { params: UpdateTaskParams; result: Empty };
  /**
   * Takes a task off the board. Its thread stays, and what that made.
   */
  "board.delete_task": { params: TaskParams; result: Empty };
  /**
   * Gives a task its thread, in a worktree of its own if the project is a
   * git repository, and has that work on it.
   */
  "board.start_task": { params: StartTaskParams; result: ThreadResult };
  /**
   * Moves a task into Done. Its thread is stopped and done too, and its
   * worktree removed.
   */
  "board.finish_task": { params: FinishTaskParams; result: SetDoneResult };
  /**
   * What finishing these would lose, before any of them is.
   */
  "board.check_finish": { params: CheckFinishParams; result: UnfinishedTasks };
  /**
   * Finishes several tasks. One that would lose work is left as it is,
   * unless the user agreed to that.
   */
  "board.finish_tasks": { params: FinishTasksParams; result: UnfinishedTasks };
  /**
   * Adds an epic after the others.
   */
  "board.create_epic": { params: CreateEpicParams; result: EpicResult };
  /**
   * Changes an epic.
   */
  "board.update_epic": { params: UpdateEpicParams; result: Empty };
  /**
   * Deletes an epic. Its tasks stay, in none.
   */
  "board.delete_epic": { params: EpicParams; result: Empty };
  /**
   * Changes how a project's board works.
   */
  "board.update": { params: UpdateBoardParams; result: Empty };
  /**
   * The project's own thread, which works on its board. It's made when it's
   * asked for first.
   */
  "board.open_thread": { params: ProjectParams; result: ThreadResult };
  /**
   * What's in a folder.
   */
  "files.list": { params: ListFolderParams; result: Folder };
  /**
   * Files by their path. Those git ignores aren't looked at.
   */
  "files.search": { params: SearchFilesParams; result: FoundFiles };
  /**
   * What git says of the files: those that changed, and those it ignores.
   */
  "files.changes": { params: CheckoutPageParams; result: FileChanges };
  /**
   * A file's lines, a page of them at a time.
   */
  "files.text": { params: ReadTextParams; result: FileText };
  /**
   * A piece of a file as it is, for images and PDFs.
   */
  "files.bytes": { params: ReadBytesParams; result: FileBytes };
  /**
   * Saves a file, there or not, unless it's another by now than the one that
   * was read.
   */
  "files.write": { params: WriteFileParams; result: WriteFileResult };
  /**
   * Makes an empty file.
   */
  "files.create": { params: CreateFileParams; result: CreatedFile };
  /**
   * Makes a folder.
   */
  "files.create_folder": { params: CreateFileParams; result: CreatedFile };
  /**
   * Names a file or folder.
   */
  "files.rename": { params: RenameFileParams; result: MoveFileResult };
  /**
   * Moves a file or folder into another folder.
   */
  "files.move": { params: MoveFileParams; result: MoveFileResult };
  /**
   * Moves files and folders to the trash of the computer.
   */
  "files.delete": { params: DeleteFilesParams; result: Empty };
  /**
   * The files that changed, without their lines.
   */
  "review.files": { params: ReviewFilesParams; result: ReviewFiles };
  /**
   * What changed in one of them. `not_found` once nothing has.
   */
  "review.file": { params: ReviewFileParams; result: ReviewLines };
  /**
   * Leaves a comment on lines of a file. It waits with the thread's others
   * until a message takes it along (`SendParams.commentIds`).
   */
  "review.add_comment": { params: AddCommentParams; result: Empty };
  /**
   * Changes what one says. `not_found` once it was sent or deleted, and
   * `invalid_params` from a client that only got its beginning (`isCut`).
   */
  "review.edit_comment": { params: EditCommentParams; result: Empty };
  /**
   * Deletes comments. Nobody is sent them.
   */
  "review.delete_comments": { params: DeleteCommentsParams; result: Empty };
  /**
   * The branches there are.
   */
  "git.branches": { params: CheckoutPageParams; result: GitBranches };
  /**
   * The project's checkouts.
   */
  "git.worktrees": { params: CheckoutParams; result: GitWorktrees };
  /**
   * Checks a branch out in the checkout, for every thread there.
   */
  "git.switch": { params: SwitchBranchParams; result: Empty };
  /**
   * Makes a worktree of the project's, on a branch.
   */
  "git.create_worktree": { params: CreateWorktreeParams; result: CreatedWorktree };
  /**
   * Deletes a worktree, not its branch. Its threads go on in the main
   * checkout.
   */
  "git.delete_worktree": { params: DeleteWorktreeParams; result: Empty };
  /**
   * Deletes a branch that's checked out nowhere.
   */
  "git.delete_branch": { params: DeleteBranchParams; result: Empty };
  /**
   * Adds an Action to a checkout's.
   */
  "actions.create": { params: CreateActionParams; result: ActionResult };
  /**
   * Names it, or has it run another command from its next run on.
   */
  "actions.update": { params: UpdateActionParams; result: Empty };
  /**
   * Deletes it, and stops it if it runs.
   */
  "actions.delete": { params: ActionParams; result: Empty };
  /**
   * Runs it, unless it runs already.
   */
  "actions.run": { params: ActionParams; result: ActionResult };
  /**
   * Stops it, if it runs. What it said stays.
   */
  "actions.stop": { params: ActionParams; result: Empty };
  /**
   * Starts a shell. One that was there before AI Leash was last started has
   * its last screen back, above the new one's.
   */
  "terminals.start": { params: StartTerminalParams; result: StartTerminalResult };
  /**
   * Types into a terminal, whatever runs in it.
   */
  "terminals.write": { params: WriteTerminalParams; result: Empty };
  /**
   * Has what runs in it draw for another size, for all who see it.
   */
  "terminals.resize": { params: ResizeTerminalParams; result: Empty };
  /**
   * Saves what a shell's terminal is titled, for when it's started again.
   */
  "terminals.set_title": { params: SetTerminalTitleParams; result: Empty };
  /**
   * The user's name for a shell, or none.
   */
  "terminals.set_name": { params: SetTerminalNameParams; result: Empty };
  /**
   * Ends a shell with all that runs in it. Nothing of it is kept.
   */
  "terminals.close": { params: TerminalParams; result: Empty };
  /**
   * Stops what an agent left running. What it said stays, and the agent is
   * told who stopped it.
   */
  "terminals.stop": { params: TerminalParams; result: Empty };
  /**
   * What a thread spent, and what its side threads and sub-agents did.
   */
  "usage.of_thread": { params: ThreadParams; result: OwnerUsage };
  /**
   * What every turn in some time spent (Settings > Usage).
   */
  "usage.report": { params: UsageReportParams; result: UsageReport };
  /**
   * Has a thread that waits for its usage limit go on by itself once that
   * resets. Its agent is started for that, if it doesn't run.
   */
  "usage.resume_at_reset": { params: ThreadParams; result: Empty };
  /**
   * The limit is over already, as the user knows: goes on now. So do the
   * other threads that wait for the same agent's.
   */
  "usage.resume_now": { params: ThreadParams; result: Empty };
  /**
   * The user goes on themselves, whenever that is.
   */
  "usage.dismiss_limit": { params: ThreadParams; result: Empty };
  /**
   * Forgets that a thread hit its limit. For a sub-agent nobody needs any
   * more.
   */
  "usage.forget_limit": { params: ThreadParams; result: Empty };
  /**
   * Changes the computer's preferences.
   */
  "preferences.update": { params: UpdatePreferencesParams; result: Empty };
  /**
   * Saves what's in a message box, unless something later is there.
   */
  "drafts.save": { params: SaveDraftParams; result: SavedDraft };
};

export type HostTopics = {
  /**
   * The projects, in the user's order.
   */
  "projects": { params: Empty; state: ProjectList; event: ProjectsEvent };
  /**
   * The threads: `threads.list` from the start, then each that changes.
   */
  "threads": { params: Empty; state: ThreadList; event: ThreadsEvent };
  /**
   * What's in a thread, a sub-agent's or a side thread too, as it's
   * written. An item can be one from before the pages a client has.
   */
  "thread": { params: ThreadParams; state: ThreadSnapshot; event: ThreadEvent };
  /**
   * The message box of a thread, or of a new one: what's picked, what can
   * be, and what's queued.
   */
  "composer": { params: ComposerParams; state: ComposerState; event: ComposerEvent };
  /**
   * What waits for the user, in any thread.
   */
  "prompts": { params: Empty; state: PromptList; event: PromptsEvent };
  /**
   * The agents a thread can be given.
   */
  "agents": { params: Empty; state: AgentList; event: AgentsEvent };
  /**
   * A project's board. Whether a task's thread runs is with the threads.
   */
  "board": { params: BoardParams; state: Board; event: BoardEvent };
  /**
   * How many tasks each project has, by column.
   */
  "boards": { params: Empty; state: BoardSummaries; event: BoardsEvent };
  /**
   * A checkout, and that something in it changed. It's watched for as long
   * as somebody follows this.
   */
  "checkout": { params: CheckoutRef; state: Checkout; event: CheckoutEvent };
  /**
   * The comments that wait to be sent to a thread's agent.
   */
  "review_comments": { params: ThreadParams; state: ReviewComments; event: ReviewCommentsEvent };
  /**
   * A checkout's Actions, and how each one's last run goes.
   */
  "actions": { params: CheckoutRef; state: Actions; event: ActionsEvent };
  /**
   * What's in a terminal: a shell's, an Action's run or one that an agent
   * left running.
   */
  "terminal": { params: FollowTerminalParams; state: TerminalState; event: TerminalEvent };
  /**
   * The user's shells, on every device.
   */
  "terminals": { params: TerminalsParams; state: TerminalList; event: TerminalListEvent };
  /**
   * What a thread's agent runs in the background, and its sub-agents.
   */
  "background_terminals": { params: ThreadParams; state: BackgroundTerminals; event: BackgroundTerminalsEvent };
  /**
   * The sub-agents a thread started.
   */
  "sub_agents": { params: ThreadParams; state: SubAgentList; event: SubAgentsEvent };
  /**
   * What the agents' accounts have used of their limits, and that a thread
   * spent something.
   */
  "usage": { params: Empty; state: UsageState; event: UsageEvent };
  /**
   * The computer's preferences.
   */
  "preferences": { params: Empty; state: HostPreferences; event: PreferencesEvent };
  /**
   * What's in a message box and isn't sent yet, as it's saved.
   */
  "draft": { params: DraftOf; state: DraftState; event: DraftEvent };
  /**
   * The files agents show the user, from now on.
   */
  "opened_files": { params: Empty; state: Empty; event: OpenedFilesEvent };
};

/** What a caller has to be allowed for each method. */
export const METHOD_ACCESS = {
  "projects.list": "read",
  "projects.add": "read_write",
  "projects.open": "read_write",
  "projects.rename": "read_write",
  "projects.reorder": "read_write",
  "projects.remove": "read_write",
  "projects.icon": "read",
  "threads.list": "read",
  "threads.find": "read",
  "threads.search": "read",
  "threads.page": "read",
  "threads.start": "read_write",
  "threads.open_side": "read_write",
  "threads.pick": "read_write",
  "threads.rename": "read_write",
  "threads.set_done": "read_write",
  "threads.link_tasks": "read_write",
  "threads.switch_worktree": "read_write",
  "threads.delete": "read_write",
  "threads.send": "read_write",
  "threads.stop": "read_write",
  "threads.retry": "read_write",
  "threads.run_command": "read_write",
  "threads.clear": "read_write",
  "threads.compact": "read_write",
  "threads.connect": "read_write",
  "queue.edit": "read_write",
  "queue.remove": "read_write",
  "queue.move": "read_write",
  "queue.send_now": "read_write",
  "composer.mentionable_threads": "read",
  "composer.mentionable_files": "read",
  "composer.starting_context": "read",
  "uploads.start": "read_write",
  "uploads.piece": "read_write",
  "uploads.finish": "read_write",
  "uploads.discard": "read_write",
  "attachments.bytes": "read",
  "prompts.answer_permission": "read",
  "prompts.answer_question": "read",
  "agents.refresh_models": "read",
  "agents.sees_images": "read",
  "agents.check_connection": "read",
  "agents.check": "read",
  "agents.check_installed": "read",
  "agents.set_default": "read_write",
  "board.task": "read",
  "board.find_task": "read",
  "board.create_task": "read_write",
  "board.update_task": "read_write",
  "board.delete_task": "read_write",
  "board.start_task": "read_write",
  "board.finish_task": "read_write",
  "board.check_finish": "read_write",
  "board.finish_tasks": "read_write",
  "board.create_epic": "read_write",
  "board.update_epic": "read_write",
  "board.delete_epic": "read_write",
  "board.update": "read_write",
  "board.open_thread": "read_write",
  "files.list": "read",
  "files.search": "read",
  "files.changes": "read",
  "files.text": "read",
  "files.bytes": "read",
  "files.write": "read_write",
  "files.create": "read_write",
  "files.create_folder": "read_write",
  "files.rename": "read_write",
  "files.move": "read_write",
  "files.delete": "read_write",
  "review.files": "read",
  "review.file": "read",
  "review.add_comment": "read_write",
  "review.edit_comment": "read_write",
  "review.delete_comments": "read_write",
  "git.branches": "read",
  "git.worktrees": "read",
  "git.switch": "read_write",
  "git.create_worktree": "read_write",
  "git.delete_worktree": "read_write",
  "git.delete_branch": "read_write",
  "actions.create": "read_write",
  "actions.update": "read_write",
  "actions.delete": "read_write",
  "actions.run": "read_write",
  "actions.stop": "read_write",
  "terminals.start": "read_write",
  "terminals.write": "read_write",
  "terminals.resize": "read_write",
  "terminals.set_title": "read_write",
  "terminals.set_name": "read_write",
  "terminals.close": "read_write",
  "terminals.stop": "read_write",
  "usage.of_thread": "read",
  "usage.report": "read",
  "usage.resume_at_reset": "read_write",
  "usage.resume_now": "read_write",
  "usage.dismiss_limit": "read_write",
  "usage.forget_limit": "read_write",
  "preferences.update": "read_write",
  "drafts.save": "read_write",
} as const;
