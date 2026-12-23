// What a phone (`apps/mobile`) and the desktop app say to each other, as JSON
// text over one WebSocket. The desktop's side is `crates/core/src/remote/`, and
// `crates/protocol/src/remote.rs` mirrors these; the phone's demo plays them
// from a script. The shapes inside are the desktop's
// own (`PermissionRequest`, `ElicitationRequest`, `ThreadEvent`).
//
// The handshake's answer has the desktop's `RemoteHost.id` in the header
// `X-AI-Leash-Id`. The phone opens with `hello`; the desktop answers `welcome` and a
// `snapshot`, or `refused` and closes. A new phone first hears `pair_pending`.
// After that the desktop sends what changes, less what its user switched off
// (Settings > Connectivity, "Send to phones"). A `type` one side doesn't know is ignored, so either can be newer.

import type { ThreadEvent } from "../transcript/index.ts";
import type {
  ElicitationAnswer,
  ElicitationRequestPayload,
  PermissionRequestPayload,
} from "../types/index.ts";

/** Goes up when an older side could no longer make sense of a newer one. */
export const REMOTE_PROTOCOL = 1;

/** A thread as the phone's list shows it; not all of `ThreadSummary`. */
export interface RemoteThread {
  id: string;
  title: string | null;
  /** Its `RemoteProject.id`; null for a thread without a project. */
  projectId: string | null;
  projectName: string | null;
  /** It's its project's own thread, which the board shows. */
  isBoard?: true;
  /** The board task it was started for. */
  taskNumber: number | null;
  /** How it is, but for waiting on the user: its prompts say that. Not
   * running, it's how the last turn ended; `idle` when there was none since
   * the desktop app started, or the user stopped it. */
  state: "idle" | "running" | "finished" | "failed" | "rate_limited";
  /** Epoch seconds, while it runs. */
  runningSince: number | null;
  /** Epoch seconds; null before the first reply. */
  lastReplyAt: number | null;
  /** Epoch seconds. What the list is ordered by. */
  updatedAt: number;
  /** What it waits on the user for, set only while the desktop's user has
   * prompts kept from phones: this is then all the phone hears of one. */
  waitingFor?: RemotePrompt["kind"];
  /** What runs under it, also while no turn of its own does. Left out when
   * nothing. */
  runningSubAgents?: number;
  /** Background terminals, its sub-agents' included. */
  runningTerminals?: number;
}

/** A project with threads. */
export interface RemoteProject {
  id: string;
  name: string;
  /** Epoch seconds. */
  lastOpenedAt: number;
}

/** An agent standing still until the user answers. */
export type RemotePrompt =
  | { kind: "permission"; request: PermissionRequestPayload }
  | { kind: "question"; request: ElicitationRequestPayload };

export interface RemoteHost {
  /** Stays the same when the address or the name changes. Announced on the
   * network too, so no secret. */
  id: string;
  /** The computer's name. */
  name: string;
  /** The desktop app's version. */
  version: string;
}

/** The desktop to the phone. */
export type HostMessage =
  // `token` comes when the user allowed a new phone, or one that's still
  // paired asked again: the phone keeps it and says it in every later `hello`.
  // One it had before stops working.
  | { type: "welcome"; protocol: number; host: RemoteHost; token?: string }
  // The user is being asked whether this phone may connect: `welcome` or
  // `refused` follows. A phone that closes the connection takes its request
  // back.
  | { type: "pair_pending"; host: RemoteHost }
  // `message` is for the phone's user. The phone doesn't try again by itself.
  | {
      type: "refused";
      // `expired`: nobody answered. `too_many`: it, or another device at its
      // address, asked too often lately.
      reason: "not_paired" | "declined" | "expired" | "too_many" | "protocol";
      message: string;
    }
  // Everything the phone shows, whole: after `welcome`, so also after every
  // reconnect, and when the user switches prompts on or off. Prompts oldest first.
  | {
      type: "snapshot";
      projects: RemoteProject[];
      threads: RemoteThread[];
      prompts: RemotePrompt[];
    }
  // Another set of projects, or one was opened: all of them, in the order they
  // were added.
  | { type: "projects"; projects: RemoteProject[] }
  // A thread is new or changed.
  | { type: "thread"; thread: RemoteThread }
  | { type: "thread_removed"; threadId: string }
  | { type: "prompt"; prompt: RemotePrompt }
  // Answered, here or on the desktop, or gone with its turn
  // (`permission://resolved`, `elicitation://resolved`).
  | { type: "prompt_resolved"; requestId: string }
  // What the desktop would notify about (its `notifications.rs` rules: not a
  // turn the user stopped, nor a sub-agent's).
  | { type: "turn_finished"; threadId: string; outcome: "completed" }
  | {
      type: "turn_finished";
      threadId: string;
      outcome: "failed";
      /** A line of what went wrong. */
      error?: string;
    }
  // It hit the agent's usage limit.
  | {
      type: "turn_finished";
      threadId: string;
      outcome: "rate_limited";
      /** Epoch seconds. */
      resetsAt?: number;
    }
  // For a thread the phone subscribed to: its transcript, live. Not used yet.
  | { type: "thread_event"; threadId: string; event: ThreadEvent };

/** The phone to the desktop. */
export type ClientMessage =
  | {
      type: "hello";
      protocol: number;
      /** `id` is random, made on first start, and another one to each
       * computer. It's a secret like the token: a phone that's still paired is
       * let in by it. */
      device: { id: string; name: string };
      token?: string;
      /** The phone's user just told it to connect here: without a token that
       * works, ask the computer's user, unless the phone is still paired. Left out when it reconnects by
       * itself. */
      pair?: boolean;
    }
  // `respond_permission` and `respond_elicitation`. One that comes too late
  // is ignored: the phone hears `prompt_resolved` either way.
  | { type: "answer_permission"; requestId: string; approved: boolean }
  | {
      type: "answer_elicitation";
      requestId: string;
      answer: ElicitationAnswer;
    }
  // Not used yet.
  | { type: "subscribe_thread"; threadId: string }
  | { type: "unsubscribe_thread"; threadId: string };
