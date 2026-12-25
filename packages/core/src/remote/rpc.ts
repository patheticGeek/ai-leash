// What the phone can ask the desktop for (`request`) and follow
// (`subscribe`) once connected: each method with what goes in and comes out,
// and each topic with its events. `crates/protocol/src/rpc.rs` mirrors it,
// under the same rules as `messages.ts` (`crates/protocol/AGENTS.md`).
//
// A method's name starts with the feature it belongs to, which both sides
// have to list. What goes in and comes out is always an object, so either can
// get more fields.

import type { RemoteThread } from "./messages.ts";
import { readThread } from "./read.ts";

/** The longest message either side takes, in bytes. A longer one ends the
 * connection. */
export const MAX_MESSAGE_BYTES = 1024 * 1024;

export interface RemoteMethods {
  /** A thread as the list has it; `not_found` for one that isn't in it. */
  "threads.get": {
    params: { threadId: string };
    result: { thread: RemoteThread };
  };
}

export type RemoteMethod = keyof RemoteMethods;

/** `thread:<id>`: that thread. */
export type RemoteTopic = `thread:${string}`;

/** How it's listed changed. */
export type ThreadTopicEvent = { type: "thread"; thread: RemoteThread };

/** Its events. With more topics: by the topic's name. */
export type TopicEvent<T extends RemoteTopic> = T extends `thread:${string}`
  ? ThreadTopicEvent
  : never;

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

const RESULTS: {
  [M in RemoteMethod]: (
    result: RemoteMethods[M]["result"],
  ) => RemoteMethods[M]["result"];
} = {
  "threads.get": (result) => ({ ...result, thread: readThread(result.thread) }),
};

/** A method's result as this app can use it. Throws if it can't at all. */
export function readResult<M extends RemoteMethod>(
  method: M,
  result: unknown,
): RemoteMethods[M]["result"] {
  return RESULTS[method](result as RemoteMethods[M]["result"]);
}

/** A topic's event as this app can use it; null for one it doesn't know. */
export function readTopicEvent<T extends RemoteTopic>(
  topic: T,
  payload: unknown,
): TopicEvent<T> | null {
  const event = payload as ThreadTopicEvent;
  if (!topic.startsWith("thread:") || event?.type !== "thread") return null;
  return { ...event, thread: readThread(event.thread) } as TopicEvent<T>;
}

/** The feature (`Offer.features`) the desktop has to list for it. */
export function featureOf(name: RemoteMethod | RemoteTopic): string {
  return name.startsWith("thread:") ? "threads" : name.split(".")[0];
}
