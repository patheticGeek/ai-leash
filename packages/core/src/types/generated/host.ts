// Generated from the Rust shapes in `crates/protocol` by its
// `generated_types_are_current` test.
// Don't edit: change the Rust and run
// `UPDATE_TS_TYPES=1 cargo test generated_types_are_current`.

export type AddProjectParams = { 
/**
 * The whole path of a folder on the host.
 */
rootPath: string, };

export type AgentSide = { agent: string, model?: string, };

export type Amount = { amount: number, 
/**
 * An ISO 4217 currency, `premium_requests`, `ai_credits`, or the agent's
 * own.
 */
unit: string, };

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

export type AttachmentKind = "image" | "text" | "file" | "unknown";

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
 * One of the project's worktrees. Left out: its main checkout.
 */
worktreePath?: string, };

export type ContextUsage = { promptTokens: number, completionTokens: number, 
/**
 * What there's room for, if the agent says.
 */
contextLength?: number, };

export type CreateThreadParams = { 
/**
 * The client's own: a new UUID. The same one again is the same thread.
 */
threadId: string, 
/**
 * Left out: in no project.
 */
projectId?: string, 
/**
 * One of the project's worktrees. Left out: its main checkout.
 */
worktreePath?: string, pick?: ThreadPick, };

export type DoneCount = { count: number, 
/**
 * Those of them that worked on a board task.
 */
taskCount: number, };

/**
 * Where there's nothing to say, either way.
 */
export type Empty = Record<symbol, never>;

export type ErrorCode = "invalid_request" | "invalid_params" | "unknown_method" | "unknown_topic" | "not_allowed" | "not_found" | "failed" | "internal" | "unknown";

export type FindThreadParams = { 
/**
 * An id, or its start as `@thread:` has it (six characters or more).
 */
handle: string, };

/**
 * What finishing a task would lose, for the user to agree to.
 */
export type FinishConfirmation = { taskId: string, taskNumber: number, taskTitle: string, 
/**
 * Files, as `git status --porcelain` has them.
 */
uncommitted: Array<string>, 
/**
 * `<short hash> <subject>` of each commit that no other branch has.
 */
unmergedCommits: Array<string>, };

/**
 * Neither when there's no such thread, or more than one.
 */
export type FoundThread = { thread?: Thread, 
/**
 * It's a sub-agent's, which no list of threads has.
 */
subAgent?: SubAgent, };

/**
 * The host's message. The types are a topic's own where the host writes one.
 */
export type FromHost = { "type": "response", id: string, result?: unknown, error?: HostError, } | { "type": "event", id: string, state?: unknown, events?: Array<unknown>, error?: HostError, } | { "type": "unknown" };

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

/**
 * Names an item in its thread. Items are in the order of their ids: by
 * `message_id`, then by `part`.
 */
export type ItemId = { messageId: number, part: number, };

export type LastPick = { 
/**
 * Left out: no thread there had an agent picked.
 */
pick?: ThreadPick, };

export type LastPickParams = { 
/**
 * Left out: among the threads in no project.
 */
projectId?: string, };

export type LastTurn = { 
/**
 * Another for each turn, also one that starts and ends in the same second.
 */
id: number, outcome: TurnOutcome, 
/**
 * In epoch seconds.
 */
endedAt: number, };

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
 * AI Leash's own permission levels, least access first.
 */
export type Permission = "ask_first" | "auto_review" | "full_access" | "unknown";

/**
 * What's left out stays as it is, and `null` clears it.
 */
export type PickParams = { threadId: string, agent?: string, model?: string | null, effort?: string | null, mode?: string | null, permission?: Permission, };

export type Plan = { "kind": "items", items: Array<PlanItem>, } | { "kind": "text", text: string, 
/**
 * Left out: one to read, that asks for nothing.
 */
approval?: PlanApproval, } | { "kind": "unknown" };

export type PlanApproval = "pending" | "approved" | "rejected" | "unknown";

export type PlanItem = { text: string, status: PlanItemStatus, };

export type PlanItemStatus = "pending" | "in_progress" | "completed" | "cancelled" | "unknown";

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
confirmedTaskId?: string, };

export type SetDoneResult = { "outcome": "changed" } | { "outcome": "needs_confirmation", confirmation: FinishConfirmation, } | { "outcome": "unknown" };

/**
 * A sub-agent that a call started. It has a thread of its own, to be
 * followed like any other.
 */
export type StartedSubAgent = { threadId: string, description: string, };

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
limitResetsAt?: number, };

export type SubAgentList = { 
/**
 * The latest first.
 */
subAgents: Array<SubAgent>, };

export type SubAgentStatus = "running" | "finished" | "failed" | "unknown";

export type TaskNotice = "started" | "taken_over" | "handed_back" | "unknown";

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
 * The worktree it runs in. Left out: its project's main checkout. Never a
 * branch, as what's checked out there can change from outside the app.
 */
worktreePath?: string, 
/**
 * The board task it works on.
 */
taskId?: string, taskNumber?: number, 
/**
 * What was picked for it. Left out when nothing was.
 */
pick?: ThreadPick, state: ThreadStatus, 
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
locations?: Array<string>, };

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
   * The items before the ones a client has. Those it has don't change by
   * it: the topic `thread` tells of these, too, once they do.
   */
  "threads.page": { params: ThreadPageParams; result: ThreadPage };
  /**
   * The sub-agents a thread started.
   */
  "threads.sub_agents": { params: ThreadParams; result: SubAgentList };
  /**
   * Makes a thread, in the checkout it keeps, for a first message to be
   * sent to.
   */
  "threads.create": { params: CreateThreadParams; result: ThreadResult };
  /**
   * Opens a side thread, a new one or one there is, in the checkout of the
   * thread it's opened from.
   */
  "threads.open_side": { params: OpenSideThreadParams; result: ThreadResult };
  /**
   * Picks who answers a thread, and how, from its next message on.
   */
  "threads.pick": { params: PickParams; result: Empty };
  /**
   * What's picked for the thread used last in a project: what a new one
   * there can start with.
   */
  "threads.last_pick": { params: LastPickParams; result: LastPick };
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
   * Deletes a thread with its side threads and sub-agents, whatever runs.
   * A sub-agent's own only once it has finished.
   */
  "threads.delete": { params: ThreadParams; result: Empty };
  /**
   * The threads the `@` picker offers: those of the same project, and its
   * own side threads.
   */
  "composer.mentionable_threads": { params: MentionableThreadsParams; result: MentionableThreads };
  /**
   * What the agent is given at the start of a thread there.
   */
  "composer.starting_context": { params: CheckoutRef; result: StartingContext };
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
  "threads.page": "read",
  "threads.sub_agents": "read",
  "threads.create": "read_write",
  "threads.open_side": "read_write",
  "threads.pick": "read_write",
  "threads.last_pick": "read",
  "threads.rename": "read_write",
  "threads.set_done": "read_write",
  "threads.delete": "read_write",
  "composer.mentionable_threads": "read",
  "composer.starting_context": "read",
} as const;
