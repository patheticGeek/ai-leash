// What a phone (`apps/mobile`) and the desktop app say to each other, as JSON
// text over one WebSocket. The desktop's side is
// `apps/desktop/src-tauri/src/remote/`, whose `messages.rs` mirrors these; the
// phone's demo plays them from a script. The shapes inside are the desktop's
// own (`PermissionRequest`, `ElicitationRequest`, `ThreadEvent`).
//
// The phone opens with `hello`; the desktop answers `welcome` and a
// `snapshot`, or `refused` and closes. After that the desktop sends what
// changes. A `type` one side doesn't know is ignored, so either can be newer.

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
  projectName: string | null;
  /** The board task it was started for. */
  taskNumber: number | null;
  /** How it is, but for waiting on the user: its prompts say that. */
  state: "idle" | "running" | "failed";
  /** Epoch seconds, while it runs. */
  runningSince: number | null;
  /** Epoch seconds; null before the first reply. */
  lastReplyAt: number | null;
}

/** An agent standing still until the user answers. */
export type RemotePrompt =
  | { kind: "permission"; request: PermissionRequestPayload }
  | { kind: "question"; request: ElicitationRequestPayload };

export interface RemoteHost {
  /** The computer's name. */
  name: string;
  /** The desktop app's version. */
  version: string;
}

/** The desktop to the phone. */
export type HostMessage =
  // `token` comes once, in return for a pairing code: the phone keeps it and
  // says it in every later `hello`.
  | { type: "welcome"; protocol: number; host: RemoteHost; token?: string }
  // The phone doesn't try again by itself.
  | {
      type: "refused";
      reason: "not_paired" | "wrong_code" | "protocol";
      message: string;
    }
  // Everything the phone shows, whole: after `welcome`, so also after every
  // reconnect. Prompts oldest first.
  | { type: "snapshot"; threads: RemoteThread[]; prompts: RemotePrompt[] }
  // A thread is new or changed.
  | { type: "thread"; thread: RemoteThread }
  | { type: "thread_removed"; threadId: string }
  | { type: "prompt"; prompt: RemotePrompt }
  // Answered, here or on the desktop, or gone with its turn
  // (`permission://resolved`, `elicitation://resolved`).
  | { type: "prompt_resolved"; requestId: string }
  // What the desktop would notify about (its `notifications.rs` rules: not a
  // turn the user stopped, nor a sub-agent's).
  | {
      type: "turn_finished";
      threadId: string;
      outcome: "completed" | "failed";
    }
  // For a thread the phone subscribed to: its transcript, live. Not used yet.
  | { type: "thread_event"; threadId: string; event: ThreadEvent };

/** The phone to the desktop. */
export type ClientMessage =
  | {
      type: "hello";
      protocol: number;
      /** `id` is random, made on first start. */
      device: { id: string; name: string };
      token?: string;
      pairingCode?: string;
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
