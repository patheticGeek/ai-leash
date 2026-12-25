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

export type ContextUsage = { promptTokens: number, completionTokens: number, 
/**
 * What there's room for, if the agent says.
 */
contextLength?: number, };

/**
 * Where there's nothing to say, either way.
 */
export type Empty = Record<symbol, never>;

export type ErrorCode = "invalid_request" | "invalid_params" | "unknown_method" | "unknown_topic" | "not_allowed" | "not_found" | "failed" | "internal" | "unknown";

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

export type LastTurn = { 
/**
 * Another for each turn, also one that starts and ends in the same second.
 */
id: number, outcome: TurnOutcome, 
/**
 * In epoch seconds.
 */
endedAt: number, };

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

/**
 * A sub-agent that a call started. It has a thread of its own, to be
 * followed like any other.
 */
export type StartedSubAgent = { threadId: string, description: string, };

export type TaskNotice = "started" | "taken_over" | "handed_back" | "unknown";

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
   * The items before the ones a client has. Those it has don't change by
   * it: the topic `thread` tells of these, too, once they do.
   */
  "threads.page": { params: ThreadPageParams; result: ThreadPage };
};

export type HostTopics = {
  /**
   * The projects, in the user's order.
   */
  "projects": { params: Empty; state: ProjectList; event: ProjectsEvent };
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
  "threads.page": "read",
} as const;
