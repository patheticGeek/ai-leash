// A thread's transcript as a desktop sends it: what's saved, a page at a time
// (`threads.history`), and what changes while the phone follows the thread
// (`ThreadTopicEvent`). `crates/protocol/src/transcript.rs` mirrors it, under
// the same rules as `messages.ts`. `readTranscript.ts` makes the app's own
// shapes of these, the ones the desktop's window shows a thread with.

import type { RemoteThread } from "./messages.ts";

export interface TranscriptItemBase {
  /** Its message's. A message can be several items, with the same one; later
   * messages have greater ones. */
  id: number;
  /** Epoch seconds. */
  at: number;
  /** How long the turn took that ended with this. */
  turnSeconds?: number;
}

/** Leave out what isn't known: a newer desktop has more. */
export type TranscriptItem = TranscriptItemBase &
  (
    | ({ type: "user"; report?: RemoteTurnReport } & RemoteUserMessage)
    | { type: "reply"; text: string; attachments?: RemoteAttachment[] }
    | { type: "thinking"; text: string }
    /** No `result`: it runs, or never finished. */
    | { type: "tool"; call: RemoteToolCall; result?: string }
    | ({ type: "note" } & RemoteNote)
    | { type: "status"; text: string }
    | ({ type: "plan" } & RemotePlanChange)
    | { type: "turn_start"; report?: RemoteTurnReport }
    | ({ type: "compaction" } & RemoteCompaction)
    | ({ type: "agent_switch" } & RemoteAgentSwitch)
  );

export interface RemoteUserMessage {
  text: string;
  attachments?: RemoteAttachment[];
  /** The threads it mentions, by their whole ids. */
  threads?: string[];
  /** The thread it came from; the user wrote it when there's none. */
  fromThreadId?: string;
}

/** Only what it is: its contents stay on the computer. */
export interface RemoteAttachment {
  id: string;
  kind: "image" | "text" | "file";
  name: string;
  mime: string;
  size: number;
  width?: number;
  height?: number;
}

export interface RemoteToolCall {
  callId?: string;
  name: string;
  arguments: unknown;
  /** ACP's (`read`, `edit`, …), of an agent that says. */
  kind?: string;
  locations?: string[];
}

export interface RemoteNote {
  text: string;
  fromThreadId?: string;
}

/** No `plan`: it's gone. */
export interface RemotePlanChange {
  planId: string;
  plan?:
    | { kind: "items"; items: { text: string; status: PlanItemStatus }[] }
    | {
        kind: "text";
        text: string;
        approval?: "pending" | "approved" | "rejected";
      };
}

export type PlanItemStatus =
  | "pending"
  | "in_progress"
  | "completed"
  | "cancelled";

export interface RemoteCompaction {
  /** The same one again has more to say about it. */
  compactionId?: string;
  summary?: string;
}

export interface RemoteAgentSwitch {
  from: { agent: string; model?: string };
  to: { agent: string; model?: string };
  handoff?: "seeded" | "generating" | "handed_off" | "failed";
  note?: string;
  error?: string;
}

export interface RemoteTurnReport {
  costs?: { amount: number; unit: string }[];
  permissionDenials?: number;
  compactions?: number;
  model?: {
    id: string;
    name?: string;
    provider?: string;
    agent?: string;
    effort?: string;
    /** None: the agent chose the effort. */
    pickedEffort?: string;
    /** The agent chose the model. */
    auto?: boolean;
  };
}

export interface RemoteContextUsage {
  promptTokens: number;
  completionTokens?: number;
  contextLength?: number;
}

export interface RemoteRateLimit {
  /** The agent's own words. */
  message: string;
  /** Epoch seconds. */
  resetsAt: number;
  /** The turn goes on by itself then. */
  resumes?: boolean;
}

/** What happens in a thread, a sub-agent's too, in order. */
export type ThreadTopicEvent =
  /** How it's listed changed. */
  | { type: "thread"; thread: RemoteThread }
  /** Someone wrote in it, and a turn starts. */
  | ({ type: "user" } & RemoteUserMessage)
  /** More of the reply, or of the thought. */
  | { type: "text" | "thinking"; text: string }
  /** What comes next is a reply or a thought of its own. */
  | { type: "message_break" }
  | { type: "status"; text: string }
  | { type: "attachment"; attachment: RemoteAttachment }
  | { type: "tool_call"; call: RemoteToolCall }
  /** What's there changed. */
  | {
      type: "tool_update";
      callId: string;
      name?: string;
      arguments?: unknown;
      kind?: string;
      locations?: string[];
    }
  /** All a running call has said so far, or the end of it. */
  | { type: "tool_output"; callId: string; output: string }
  | { type: "tool_result"; callId?: string; result: string }
  /** The call started a sub-agent; `thread:<threadId>` is a topic too. */
  | {
      type: "sub_agent_start";
      callId?: string;
      threadId: string;
      description: string;
      prompt: string;
      model?: string;
      effort?: string;
    }
  | ({ type: "note" } & RemoteNote)
  | ({ type: "plan" } & RemotePlanChange)
  /** The agent started a turn by itself. */
  | { type: "turn_start" }
  | { type: "turn_report"; report: RemoteTurnReport }
  | ({ type: "compaction" } & RemoteCompaction)
  /** The latest again: more is known about it. */
  | ({ type: "agent_switch" } & RemoteAgentSwitch)
  | { type: "usage"; usage?: RemoteContextUsage }
  /** No `rateLimit`: it no longer waits. */
  | { type: "rate_limit"; rateLimit?: RemoteRateLimit }
  /** The turn ended, and all of it is saved. */
  | { type: "done" }
  | { type: "error"; message: string }
  /** What was there is gone, or something else: read the history again. */
  | { type: "history_changed" }
  /** Its agent couldn't take up its session again. No `message`: that's no
   * longer so. */
  | { type: "session_lost"; message?: string }
  /** Whether its agent can see what was said before it connected. */
  | { type: "history_hidden"; hidden: boolean };
