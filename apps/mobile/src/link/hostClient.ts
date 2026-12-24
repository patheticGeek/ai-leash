// Asking a computer for something and following what changes there, over the
// link: `RemoteMethods` and `RemoteTopic` in core. The plugin passes these
// messages on unread, so what waits for an answer lives here, in the page, and
// goes with it.
//
// Nothing is followed while the page is hidden: it would keep the phone busy
// with what nobody sees. The app's two activities share a connection but not a
// page. Both hear every answer, so ids are a page's own, and only the page in
// front follows anything.

import {
  featureOf,
  type HostMessage,
  MAX_MESSAGE_BYTES,
  type RemoteMethod,
  type RemoteMethods,
  type RemoteTopic,
  type RpcErrorCode,
  readResult,
  readRpcError,
  readTopicEvent,
  type TopicEvent,
} from "@ai-leash/core/remote";
import type { ComputerLink, HostLink } from "./hostLink";

/** A little longer than the computer gives itself (`ANSWER_WITHIN` in
 * `crates/core/src/remote/rpc.rs`), so its own word on it comes first. */
const ANSWER_WITHIN_MS = 65_000;

export type RemoteErrorCode =
  | RpcErrorCode
  /** The computer's app is too old for it. */
  | "unsupported"
  /** It wasn't sent. */
  | "not_connected"
  /** It was sent, and may have been done. */
  | "connection_lost";

/** `message` can be shown to the user. */
export class RemoteError extends Error {
  readonly code: RemoteErrorCode;

  constructor(code: RemoteErrorCode, message: string) {
    super(message);
    this.name = "RemoteError";
    this.code = code;
  }
}

export interface RequestOptions {
  /** Stops waiting. The computer isn't told, and may still do it. */
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface TopicListener<T extends RemoteTopic> {
  onEvent: (event: TopicEvent<T>) => void;
  /** Events come from here on, but some may have been missed before: read what
   * they're about anew. At first, and after each reconnect, each return to the
   * app and whenever the phone fell behind. */
  onStart?: () => void;
  /** It can't be followed. Tried again only on the next connection. */
  onError?: (error: RemoteError) => void;
}

export interface HostClient {
  /** Rejects with a `RemoteError`, or the signal's reason. */
  request: <M extends RemoteMethod>(
    computerId: string,
    method: M,
    params: RemoteMethods[M]["params"],
    options?: RequestOptions,
  ) => Promise<RemoteMethods[M]["result"]>;
  /** Until the function it returns is called, over as many connections as
   * there are. */
  subscribe: <T extends RemoteTopic>(
    computerId: string,
    topic: T,
    listener: TopicListener<T>,
  ) => () => void;
  close: () => void;
}

interface Waiting {
  computerId: string;
  answer: (message: HostMessage & { type: "response" }) => void;
  fail: (error: RemoteError) => void;
}

interface Followed {
  computerId: string;
  topic: RemoteTopic;
  listeners: Set<TopicListener<RemoteTopic>>;
  /** `refused` until the next connection. */
  status: "idle" | "following" | "refused";
}

const byteLength = (text: string) => new TextEncoder().encode(text).length;

export function createHostClient(link: HostLink): HostClient {
  const page = Math.random().toString(36).slice(2);
  let asked = 0;
  const waiting = new Map<string, Waiting>();
  const followed = new Map<string, Followed>();
  // What's sent goes through Tauri by itself, so in any order: a topic's
  // messages wait for each other.
  let queue: Promise<void> = Promise.resolve();

  const keyOf = (computerId: string, topic: string) => `${computerId} ${topic}`;
  const find = (computerId: string) =>
    link.getState()?.computers.find((c) => c.id === computerId);
  const supports = (computer: ComputerLink, name: RemoteMethod | RemoteTopic) =>
    computer.features?.includes(featureOf(name)) ?? false;
  const unsupported = ({ name }: ComputerLink) =>
    new RemoteError("unsupported", `Update AI Leash on ${name} to do this.`);

  const enqueue = (run: () => Promise<void> | void) => {
    queue = queue.then(run).catch((e) => console.error("[remote]", e));
  };

  const isCurrent = (f: Followed) =>
    f.status === "following" &&
    followed.get(keyOf(f.computerId, f.topic)) === f;

  function follow(f: Followed) {
    f.status = "following";
    enqueue(async () => {
      if (!isCurrent(f)) return;
      const { computerId, topic } = f;
      try {
        await link.send(computerId, { type: "subscribe", topic });
      } catch {
        // The connection is gone: `sync` follows it on the next.
        return;
      }
      if (!isCurrent(f)) return;
      for (const listener of [...f.listeners]) listener.onStart?.();
    });
  }

  const unfollow = ({ computerId, topic }: Followed) =>
    enqueue(() =>
      link.send(computerId, { type: "unsubscribe", topic }).catch(() => {}),
    );

  function refuse(f: Followed, error: RemoteError) {
    f.status = "refused";
    for (const listener of [...f.listeners]) listener.onError?.(error);
  }

  function syncOne(f: Followed) {
    const computer = find(f.computerId);
    if (computer?.phase !== "connected") {
      f.status = "idle";
    } else if (document.hidden) {
      if (f.status !== "following") return;
      f.status = "idle";
      unfollow(f);
    } else if (f.status === "idle") {
      if (supports(computer, f.topic)) follow(f);
      else refuse(f, unsupported(computer));
    }
  }

  function sync() {
    for (const { computerId, fail } of [...waiting.values()]) {
      const computer = find(computerId);
      if (computer?.phase === "connected") continue;
      const name = computer?.name ?? "the computer";
      fail(
        new RemoteError(
          "connection_lost",
          `The connection to ${name} was lost.`,
        ),
      );
    }
    for (const f of [...followed.values()]) syncOne(f);
  }

  function receive(computerId: string, message: HostMessage) {
    if (message.type === "response") {
      const request = waiting.get(message.id);
      if (request?.computerId === computerId) request.answer(message);
      return;
    }
    if (message.type !== "event" && message.type !== "unsubscribed") return;
    const f = followed.get(keyOf(computerId, message.topic));
    if (f?.status !== "following") return;
    if (message.type === "event") {
      const event = readTopicEvent(f.topic, message.payload);
      if (!event) return;
      for (const listener of [...f.listeners]) listener.onEvent(event);
      return;
    }
    const { code, message: text } = readRpcError(message.error);
    if (code === "lagged") {
      f.status = "idle";
      syncOne(f);
    } else {
      refuse(f, new RemoteError(code, text));
    }
  }

  const stopListening = [link.subscribe(sync), link.onMessage(receive)];
  document.addEventListener("visibilitychange", sync);

  return {
    request: (computerId, method, params, options = {}) =>
      new Promise((resolve, reject) => {
        const { signal, timeoutMs = ANSWER_WITHIN_MS } = options;
        signal?.throwIfAborted();
        const computer = find(computerId);
        if (computer?.phase !== "connected") {
          const name = computer?.name ?? "the computer";
          throw new RemoteError("not_connected", `Not connected to ${name}.`);
        }
        if (!supports(computer, method)) throw unsupported(computer);
        const id = `${page}-${asked++}`;
        const message = { type: "request", id, method, params } as const;
        if (byteLength(JSON.stringify(message)) > MAX_MESSAGE_BYTES) {
          throw new RemoteError("too_large", "That's too much to send.");
        }

        const settle = () => {
          waiting.delete(id);
          clearTimeout(timer);
          signal?.removeEventListener("abort", abort);
        };
        const fail = (error: unknown) => {
          settle();
          reject(error);
        };
        const abort = () => fail(signal?.reason);
        const timer = setTimeout(
          () =>
            fail(new RemoteError("timeout", `${computer.name} took too long.`)),
          timeoutMs,
        );
        signal?.addEventListener("abort", abort);
        waiting.set(id, {
          computerId,
          fail,
          answer: ({ error, result }) => {
            if (error) {
              const { code, message: text } = readRpcError(error);
              return fail(new RemoteError(code, text));
            }
            settle();
            try {
              resolve(readResult(method, result));
            } catch {
              const text = `${computer.name} gave an answer this app can't read.`;
              reject(new RemoteError("failed", text));
            }
          },
        });
        link.send(computerId, message).catch(() => {
          // Answered or given up on meanwhile: nothing changes any more.
          if (!waiting.has(id)) return;
          const text = `Not connected to ${computer.name}.`;
          fail(new RemoteError("not_connected", text));
        });
      }),

    subscribe: (computerId, topic, listener) => {
      const key = keyOf(computerId, topic);
      let f = followed.get(key);
      if (!f) {
        f = { computerId, topic, listeners: new Set(), status: "idle" };
        followed.set(key, f);
      }
      const entry = f;
      // A topic's listeners all take that topic's events.
      const added = { ...listener } as unknown as TopicListener<RemoteTopic>;
      entry.listeners.add(added);
      if (entry.status === "following") {
        enqueue(() => {
          if (isCurrent(entry) && entry.listeners.has(added)) added.onStart?.();
        });
      } else {
        // Refused before: this one has to hear it too.
        entry.status = "idle";
        syncOne(entry);
      }
      return () => {
        if (!entry.listeners.delete(added) || entry.listeners.size > 0) return;
        followed.delete(key);
        if (entry.status === "following") unfollow(entry);
      };
    },

    close: () => {
      for (const stop of stopListening) stop();
      document.removeEventListener("visibilitychange", sync);
      for (const f of followed.values()) {
        if (f.status === "following") unfollow(f);
      }
      followed.clear();
      for (const { fail } of [...waiting.values()]) {
        fail(new RemoteError("connection_lost", "The app stopped waiting."));
      }
    },
  };
}
