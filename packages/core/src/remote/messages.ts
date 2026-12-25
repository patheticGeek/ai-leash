// What a phone (`apps/mobile`) and the desktop app say to each other, as JSON
// text over one WebSocket, encrypted unless one of the two is too old to. The desktop's side is `crates/core/src/remote/`, and
// `crates/protocol/src/remote.rs` mirrors these; the phone's demo plays them
// from a script. The shapes inside are the desktop's
// own (`PermissionRequest`, `ElicitationRequest`).
//
// The handshake's answer has the desktop's `RemoteHost.id` in the header
// `X-AI-Leash-Id`. The phone opens with `hello`; the desktop answers `welcome` and a
// `snapshot`, or `refused` and closes. A new phone first hears `pair_pending`.
// After that the desktop sends what changes, less what its user switched off
// (Settings > Connectivity, "Send to phones"). Anything else the phone asks for
// (`request`) or follows (`subscribe`): `rpc.ts` has what there is.
//
// The two apps update apart, so either can be some versions older or newer.
// `Offer` says what each can do, and the reader never minds what it doesn't
// know: other fields and `type`s are ignored, and `read.ts` has what a value
// it doesn't know stands for. How to change a message without breaking older
// apps is in `crates/protocol/AGENTS.md`; `crates/protocol/fixtures/` has one
// of each, which the tests of all three sides read.

import type {
  ElicitationAnswer,
  ElicitationRequestPayload,
  PermissionRequestPayload,
} from "../types/index.ts";
import type { RpcError } from "./rpc.ts";

/** What an app can do, in its `hello` or `welcome`. They speak the highest
 * version both know; with none in common the desktop refuses, or the phone
 * hangs up. */
export interface Offer {
  /** The newest version of these messages it knows. */
  protocol: number;
  /** The oldest it still speaks. Left out: `protocol` is the only one. */
  minProtocol?: number;
  /** The optional parts it knows (`feature` in `remote.rs`): only what both
   * list is used. Left out by apps from before there was a list, which know
   * the first three. */
  features?: string[];
}

/** A thread as the phone's list shows it; not all of `ThreadSummary`. */
export interface RemoteThread {
  id: string;
  title: string | null;
  /** Its `RemoteProject.id`; null for a thread without a project. */
  projectId: string | null;
  projectName: string | null;
  /** What's checked out where it works. Left out when nothing is, for one that's
   * done or has no project, and by older desktops. */
  branch?: string;
  /** It's its project's own thread, which the board shows. */
  isBoard?: true;
  /** Marked done. In the list all the same while it runs or waits; the others
   * are asked for (`threads.done`). */
  isDone?: true;
  /** The board task it was started for. */
  taskNumber: number | null;
  /** How it is, but for waiting on the user: its prompts say that. Not
   * running, it's how the last turn ended; `idle` when there was none since
   * the desktop app started, or the user stopped it. Also `idle`: one this
   * app doesn't know. */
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

/** The threads that are done, without the threads themselves (`threads.done`). */
export interface DoneThreads {
  count: number;
  /** Of those, the ones with a board task. */
  taskCount: number;
  /** Another one whenever anything about any of them is different: what was
   * asked for before is out of date then. */
  version: string;
}

/** A project the desktop's nav panel lists. */
export interface RemoteProject {
  id: string;
  /** As the nav panel shows it. */
  name: string;
  /** Epoch seconds. */
  lastOpenedAt: number;
  /** The image its folder uses as its icon, from there on: `files.bytes` has it.
   * Left out when there is none. */
  iconPath?: string;
  /** All of its threads, those too that are done, and its own: what goes with it
   * (`board.remove_project`). Left out when none, and by older desktops. */
  threadCount?: number;
}

/** An agent standing still until the user answers. */
export type RemotePrompt =
  | { kind: "permission"; request: PermissionRequestPayload }
  | { kind: "question"; request: ElicitationRequestPayload }
  // A newer desktop's, that this app can't show: it's to be answered there.
  | { kind: "unknown"; request: UnknownRequest };

/** What every request has, whatever its kind. */
export interface UnknownRequest {
  id: string;
  threadId: string;
  /** For a sub-agent's: the thread it works for. */
  ownerThreadId?: string | null;
}

export interface RemoteHost {
  /** Stays the same when the address or the name changes. Announced on the
   * network too, so no secret. */
  id: string;
  /** The computer's name. */
  name: string;
  /** The desktop app's version. */
  version: string;
}

/** What the desktop's user lets this phone do (Settings > Connectivity). The
 * desktop checks it by itself: this is for showing what's possible. */
export interface RemoteAccess {
  /** `read`: look, be notified and answer prompts. `read_write`: everything,
   * terminals and commands of one's own included. */
  level: "read" | "read_write";
}

/** The desktop to the phone. */
export type HostMessage =
  // `token` comes when the user allowed a new phone, or one that's still
  // paired asked again: the phone keeps it and says it in every later `hello`.
  // One it had before stops working.
  // `access`: left out by a desktop from before it could be chosen, where every
  // phone has the least.
  | ({
      type: "welcome";
      host: RemoteHost;
      token?: string;
      access?: RemoteAccess;
    } & Offer)
  // The user changed it. What the phone follows and no longer may ends with an
  // `unsubscribed`.
  | { type: "access"; access: RemoteAccess }
  // The user is being asked whether this phone may connect: `welcome` or
  // `refused` follows. A phone that closes the connection takes its request
  // back.
  | { type: "pair_pending"; host: RemoteHost }
  // `message` is for the phone's user. The phone doesn't try again by itself.
  | {
      type: "refused";
      // `expired`: nobody answered. `too_many`: it, or another device at its
      // address, asked too often lately.
      // `phone_too_old` and `desktop_too_old`: no version in common until that
      // one is updated. `protocol`: what the first desktops said for the
      // latter.
      reason:
        | "not_paired"
        | "declined"
        | "expired"
        | "too_many"
        | "phone_too_old"
        | "desktop_too_old"
        | "protocol";
      message: string;
    }
  // Everything the phone shows, whole: after `welcome`, so also after every
  // reconnect, and when the user switches prompts on or off. Prompts oldest first.
  | {
      type: "snapshot";
      projects: RemoteProject[];
      threads: RemoteThread[];
      prompts: RemotePrompt[];
      /** Left out by a desktop that has no `threads.done`. */
      done?: DoneThreads;
    }
  // Another set of projects, or one was opened: all of them, in the nav
  // panel's order.
  | { type: "projects"; projects: RemoteProject[] }
  // A thread is new or changed.
  | { type: "thread"; thread: RemoteThread }
  | { type: "thread_removed"; threadId: string }
  | { type: "done_threads"; done: DoneThreads }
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
  // To the `request` with this `id`: what its method gives (`RemoteMethods`),
  // or why not. In any order.
  | { type: "response"; id: string; result: unknown; error?: undefined }
  | { type: "response"; id: string; error: RpcError; result?: undefined }
  // On a topic the phone subscribed to (`TopicEvent`).
  | { type: "event"; topic: string; payload: unknown }
  // The phone doesn't follow this topic, or no longer: it can't, or it missed
  // some of it (`lagged`) and has to start over.
  | { type: "unsubscribed"; topic: string; error: RpcError };

/** The phone to the desktop. */
export type ClientMessage =
  | ({
      type: "hello";
      /** `id` is random, made on first start, and another one to each
       * computer. It's a secret like the token: a phone that's still paired is
       * let in by it. */
      device: {
        id: string;
        name: string;
        /** The phone app's version. */
        version?: string;
      };
      token?: string;
      /** The phone's user just told it to connect here: without a token that
       * works, ask the computer's user, unless the phone is still paired. Left out when it reconnects by
       * itself. */
      pair?: boolean;
    } & Offer)
  // `respond_permission` and `respond_elicitation`. One that comes too late
  // is ignored: the phone hears `prompt_resolved` either way.
  | {
      type: "answer_permission";
      requestId: string;
      approved: boolean;
      /** What to change, with a rejected plan: only to a computer that lists
       * `plan_feedback`. */
      feedback?: string;
    }
  | {
      type: "answer_elicitation";
      requestId: string;
      answer: ElicitationAnswer;
    }
  // `id` is the phone's own, for telling the answers apart. `method` and
  // `params` are `RemoteMethods`'.
  | { type: "request"; id: string; method: string; params: unknown }
  // Until `unsubscribe` or the connection ends: after a reconnect the phone
  // says it again. Nothing says that it began, but a `request` sent after it
  // is answered after it, so what that reads misses nothing.
  | { type: "subscribe"; topic: string }
  | { type: "unsubscribe"; topic: string };
