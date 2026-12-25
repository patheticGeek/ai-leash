// What the phone can ask the desktop for (`request`) and follow
// (`subscribe`) once connected: each method with what goes in and comes out,
// and each topic with its events. `crates/protocol/src/rpc.rs` mirrors it,
// under the same rules as `messages.ts` (`crates/protocol/AGENTS.md`).
//
// A method's name starts with the feature it belongs to, which both sides
// have to list. What goes in and comes out is always an object, so either can
// get more fields.

import {
  type BoardMethods,
  type BoardTopicEvent,
  readBoardEvent,
  readNewTask,
  readRemoteBoard,
  readSummaries,
  readTaskDetails,
} from "./board.ts";
import {
  type AgentModels,
  type ComposeMethods,
  type ComposeTopicEvent,
  readComposeEvent,
  readComposeOptions,
} from "./compose.ts";
import {
  type DraftsMethods,
  type DraftsTopic,
  type DraftsTopicEvent,
  readDraftsEvent,
} from "./drafts.ts";
import {
  type FilesMethods,
  readChanges,
  readFileText,
  readFolder,
  readFound,
} from "./files.ts";
import { type GitMethods, readBranches, readWorktrees } from "./git.ts";
import type { RemoteThread } from "./messages.ts";
import { type NewThreadMethods, readStartsWith } from "./newThread.ts";
import type { PreferencesMethods } from "./preferences.ts";
import { readThread } from "./read.ts";
import {
  type ReviewMethods,
  type ReviewTopicEvent,
  readReviewComments,
  readReviewEvent,
  readReviewFile,
  readReviewFiles,
} from "./review.ts";
import { readSetDone, type ThreadActionsMethods } from "./threadActions.ts";
import type {
  RemoteContextUsage,
  RemoteRateLimit,
  ThreadTopicEvent,
  TranscriptItem,
} from "./transcript.ts";
import { readAgentQuotas, type UsageMethods } from "./usageLimits.ts";

/** The longest message either side takes, in bytes. A longer one ends the
 * connection. */
export const MAX_MESSAGE_BYTES = 1024 * 1024;

export interface RemoteMethods
  extends ComposeMethods,
    NewThreadMethods,
    ThreadActionsMethods,
    UsageMethods,
    BoardMethods,
    ReviewMethods,
    FilesMethods,
    GitMethods,
    PreferencesMethods,
    DraftsMethods {
  /** A thread as the list has it; `not_found` for one that's neither in it nor
   * done, nor a project's own. */
  "threads.get": {
    params: { threadId: string };
    result: { thread: RemoteThread };
  };
  /** A page of what's saved of any thread, also one that isn't in the list: a
   * sub-agent's, a side thread. From the end, or before an earlier page's
   * `before`. While a turn runs it can have what also came as an event, or
   * lack the last of it; after `done` it has everything. */
  "threads.history": {
    /** `limit`: about how many messages. */
    params: { threadId: string; before?: number; limit?: number };
    /** `items` are oldest first. No `before`: there's nothing older. */
    result: { items: TranscriptItem[]; before?: number };
  };
  /** What the topic's `usage` and `rate_limit` last said. */
  "threads.status": {
    params: { threadId: string };
    result: { usage?: RemoteContextUsage; rateLimit?: RemoteRateLimit };
  };
  /** The threads that belong to one, and aren't in the list themselves, and the
   * background terminals that run under it. */
  "threads.related": {
    params: { threadId: string };
    result: {
      subAgents: RemoteSubAgent[];
      sideThreads: RemoteSideThread[];
      /** Its sub-agents' too, the first started first. As many as its
       * `runningTerminals`: when that changes, so did these. */
      terminals: RemoteTerminal[];
    };
  };
  /** A page of the threads that are done, those that run too: from the latest,
   * or below an earlier page. What came is out of date once
   * `DoneThreads.version` is another. */
  "threads.done": {
    params: {
      before?: DoneBefore;
      /** How many threads. A page can have fewer, to fit in a message. */
      limit?: number;
      /** Only those with every word of it in their title, project or task, also
       * with other letters in between. In the same order: ranking them is up to
       * the phone. */
      query?: string;
      /** Leaves out those with a board task. */
      withoutTasks?: true;
    };
    /** No `before`: there are no more. */
    result: { threads: RemoteThread[]; before?: DoneBefore };
  };
}

/** Where a page of done threads begins: right after this one, whether that's
 * still there or not. */
export interface DoneBefore {
  updatedAt: number;
  id: string;
}

export interface RemoteSubAgent {
  /** Its thread's. */
  id: string;
  description: string;
  state: "running" | "finished" | "failed";
  model?: string;
  effort?: string;
  /** Epoch seconds, as the next. */
  startedAt: number;
  finishedAt?: number;
  /** It stopped at a usage limit that isn't dealt with, which resets then.
   * Epoch seconds. */
  limitResetsAt?: number;
}

/** A command an agent keeps running in the background. */
export interface RemoteTerminal {
  id: string;
  /** Who started it: the thread, or one of its sub-agents. */
  threadId: string;
  /** What its agent called it, or else the command. */
  name: string;
  /** Epoch seconds. */
  startedAt: number;
}

export interface RemoteSideThread {
  id: string;
  title?: string;
  /** Epoch seconds, as the next. */
  updatedAt: number;
  /** While a turn runs in it. */
  runningSince?: number;
}

export type RemoteMethod = keyof RemoteMethods;

/** `thread:<id>`: that thread, a sub-agent's or a side thread too.
 * `compose:<id>`: what changes around its message box. `board:<project id>`:
 * that project's board. `review:<id>`: a thread's review comments.
 * `drafts:…`: what's in a message box and isn't sent yet. */
export type RemoteTopic =
  | `thread:${string}`
  | `compose:${string}`
  | `board:${string}`
  | `review:${string}`
  | DraftsTopic;

export type TopicEvent<T extends RemoteTopic> = T extends `thread:${string}`
  ? ThreadTopicEvent
  : T extends `board:${string}`
    ? BoardTopicEvent
    : T extends `review:${string}`
      ? ReviewTopicEvent
      : T extends DraftsTopic
        ? DraftsTopicEvent
        : ComposeTopicEvent;

const ERROR_CODES = [
  // The desktop doesn't have it, or this phone didn't list its feature.
  "unknown_method",
  "unknown_topic",
  "invalid_params",
  // The desktop's user doesn't let this phone do it.
  "not_allowed",
  // What it's about isn't there (any more).
  "not_found",
  // The answer, or the request, is over `MAX_MESSAGE_BYTES`.
  "too_large",
  // The phone already waits for, or follows, too much at once.
  "busy",
  // It took too long. It may still have been done.
  "timeout",
  // Of a subscription: the phone fell behind and missed some.
  "lagged",
  // It was tried, and didn't work.
  "failed",
] as const;

export type RpcErrorCode = (typeof ERROR_CODES)[number];

/** `message` is for the phone's user. */
export interface RpcError {
  code: RpcErrorCode;
  message: string;
}

/** A code of a newer desktop's is a failure like any other. */
export function readRpcError(error: RpcError): RpcError {
  const { code, message } = error;
  return {
    code: ERROR_CODES.includes(code) ? code : "failed",
    message: message ?? "",
  };
}

const SUB_AGENT_STATES: readonly RemoteSubAgent["state"][] = [
  "running",
  "finished",
  "failed",
];

const asItIs = <T extends object>(result: T): T => ({ ...result });

const readModels = ({ agents }: { agents: AgentModels[] }) => ({
  agents: agents.map((agent) => ({ ...agent, models: agent.models ?? [] })),
});

const RESULTS: {
  [M in RemoteMethod]: (
    result: RemoteMethods[M]["result"],
  ) => RemoteMethods[M]["result"];
} = {
  "threads.get": (result) => ({ ...result, thread: readThread(result.thread) }),
  // What's in one is read where it's shown (`readTranscript`).
  "threads.history": (result) => ({ ...result, items: [...result.items] }),
  "threads.status": asItIs,
  "threads.related": ({
    subAgents = [],
    sideThreads = [],
    terminals = [],
  }) => ({
    subAgents: subAgents.map((agent) => ({
      ...agent,
      state: SUB_AGENT_STATES.includes(agent.state) ? agent.state : "finished",
    })),
    sideThreads,
    terminals,
  }),
  "threads.done": (result) => ({
    ...result,
    threads: result.threads.map(readThread),
  }),
  "compose.send": asItIs,
  "compose.stop": asItIs,
  "compose.retry": asItIs,
  "compose.run_command": asItIs,
  "compose.clear": asItIs,
  "compose.compact": asItIs,
  "compose.queue": ({ messages }) => ({ messages: [...messages] }),
  "compose.queue_edit": asItIs,
  "compose.queue_remove": asItIs,
  "compose.queue_move": asItIs,
  "compose.queue_send_now": asItIs,
  "compose.options": readComposeOptions,
  "compose.models": readModels,
  "compose.pick": readComposeOptions,
  "compose.files": ({ files }) => ({ files: [...files] }),
  "compose.threads": ({ threads }) => ({ threads: [...threads] }),
  "compose.upload_start": asItIs,
  "compose.upload_piece": asItIs,
  "compose.upload_finish": asItIs,
  "compose.upload_discard": asItIs,
  "compose.new_session": asItIs,
  "compose.sees_images": asItIs,
  "new_thread.projects": ({ projects }) => ({ projects: [...projects] }),
  "new_thread.options": readComposeOptions,
  "new_thread.models": readModels,
  "new_thread.checkouts": ({ main, worktrees = [], branches = [] }) => ({
    ...(main ? { main } : {}),
    worktrees,
    branches,
  }),
  "new_thread.starts_with": readStartsWith,
  "new_thread.files": ({ files }) => ({ files: [...files] }),
  "new_thread.threads": ({ threads }) => ({ threads: [...threads] }),
  "new_thread.start": asItIs,
  "thread_actions.rename": asItIs,
  "thread_actions.set_done": readSetDone,
  "thread_actions.delete": asItIs,
  "thread_actions.open_side_thread": asItIs,
  "thread_actions.delete_sub_agent": asItIs,
  "thread_actions.stop_terminal": asItIs,
  "usage.quota": readAgentQuotas,
  "usage.resume_at_reset": asItIs,
  "usage.resume_now": asItIs,
  "usage.dismiss_limit": asItIs,
  "usage.forget_limit": asItIs,
  "board.get": readRemoteBoard,
  "board.summaries": readSummaries,
  "board.task": readTaskDetails,
  "board.options": readComposeOptions,
  "board.open_thread": asItIs,
  "board.create_task": readNewTask,
  "board.update_task": asItIs,
  "board.move_task": asItIs,
  "board.delete_task": asItIs,
  "board.start_task": asItIs,
  "board.finish_task": readSetDone,
  "board.create_epic": asItIs,
  "board.update_epic": asItIs,
  "board.delete_epic": asItIs,
  "board.remove_project": asItIs,
  "review.files": readReviewFiles,
  "review.file": readReviewFile,
  "review.comments": readReviewComments,
  "review.add_comment": asItIs,
  "review.edit_comment": asItIs,
  "review.delete_comments": asItIs,
  "review.send": asItIs,
  "files.list": readFolder,
  "files.search": readFound,
  "files.changes": readChanges,
  "files.text": readFileText,
  "files.bytes": asItIs,
  "git.branches": readBranches,
  "git.worktrees": readWorktrees,
  "git.switch": asItIs,
  "git.create_worktree": asItIs,
  "git.delete_worktree": asItIs,
  "git.delete_branch": asItIs,
  "preferences.get": asItIs,
  "preferences.set": asItIs,
  "drafts.get": asItIs,
  "drafts.set": asItIs,
};

/** A method's result as this app can use it. Throws if it can't at all. */
export function readResult<M extends RemoteMethod>(
  method: M,
  result: unknown,
): RemoteMethods[M]["result"] {
  return RESULTS[method](result as RemoteMethods[M]["result"]);
}

/** A topic's event as this app can use it; null for one that isn't any. A
 * thread's that it doesn't know comes as it is, and `readThreadEvent` makes
 * nothing of it. */
export function readTopicEvent<T extends RemoteTopic>(
  topic: T,
  payload: unknown,
): TopicEvent<T> | null {
  const event = payload as
    | ThreadTopicEvent
    | ComposeTopicEvent
    | BoardTopicEvent
    | ReviewTopicEvent
    | DraftsTopicEvent;
  if (!event?.type) return null;
  if (topic.startsWith("compose:")) {
    return readComposeEvent(event as ComposeTopicEvent) as TopicEvent<T> | null;
  }
  if (topic.startsWith("board:")) {
    return readBoardEvent(event as BoardTopicEvent) as TopicEvent<T> | null;
  }
  if (topic.startsWith("review:")) {
    return readReviewEvent(event as ReviewTopicEvent) as TopicEvent<T> | null;
  }
  if (topic.startsWith("drafts:")) {
    return readDraftsEvent(event as DraftsTopicEvent) as TopicEvent<T> | null;
  }
  if (!topic.startsWith("thread:")) return null;
  return (
    event.type === "thread"
      ? { ...event, thread: readThread(event.thread) }
      : event
  ) as TopicEvent<T>;
}

/** The feature (`Offer.features`) the desktop has to list for it. */
export function featureOf(name: RemoteMethod | RemoteTopic): string {
  if (name.startsWith("thread:")) return "threads";
  return name.split(/[.:]/)[0];
}
