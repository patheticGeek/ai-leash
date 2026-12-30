// The host API over the phone's link to one computer, for `createHostClient`.
// The plugin passes these messages on unread, so what waits for an answer and
// what's followed live here, in the page, and go with it.
//
// Connections come and go underneath. What's followed is followed again on the
// next one, which tells it anew, also what the computer had stopped telling: it
// may be able to by then. A request that got no answer is asked again
// with the same id, by which the computer knows it and doesn't do it twice
// (`crates/core/src/host/asked.rs`).
//
// Nothing is followed while the page is hidden: it would keep the phone busy
// with what nobody sees.
//
// A topic's events are handed on once a frame: a reply can come faster than the
// screen draws, and each hand-over draws what follows it again.
//
// The app's two activities share a connection but not a
// page. Both hear every answer, so ids are a page's own.

import type { CallError, Transport } from "@ai-leash/core/host";
import { supports } from "@ai-leash/core/remote";
import type {
  FromHost,
  HostMethods,
  HostTopics,
  ToHost,
} from "@ai-leash/core/types";
import type { HostLink } from "./hostLink";

/** The computer hangs up on a longer one (`MAX_MESSAGE_BYTES` in
 * `crates/core/src/remote/server.rs`). */
const MAX_MESSAGE_BYTES = 1024 * 1024;

/** How long a request waits for a lost connection to come back: the MCP SDK's
 * `DEFAULT_REQUEST_TIMEOUT_MSEC`. While there's one it waits as long as the
 * computer takes, as in the desktop's window. */
const RECONNECT_WITHIN_MS = 60_000;

/** How long after it was asked a request may be asked again. The computer
 * forgets what came of one 5 minutes after it was done (`REMEMBERED` in
 * `asked.rs`), and would do it a second time: this leaves a minute to get
 * there. */
const ASK_AGAIN_WITHIN_MS = 4 * 60_000;

interface Asked {
  message: ToHost & { type: "request" };
  at: number;
  resolve: (result: unknown) => void;
  reject: (error: unknown) => void;
}

interface Followed {
  topic: string;
  params: object;
  handlers: Parameters<Transport["subscribe"]>[2];
  /** On this connection: null while it isn't followed. A new one each time, so
   * nothing that was still under way is taken for what comes after it. */
  id: string | null;
  sent: Promise<void>;
  /** The computer stopped telling, or can't: nothing until the next
   * connection. */
  hasEnded: boolean;
  /** Events that came since the last frame. */
  held: unknown[];
}

/** As the plugin writes it: Android's `JSONObject` escapes a slash. */
const bytesOf = (message: ToHost) =>
  new TextEncoder().encode(JSON.stringify(message).replaceAll("/", "\\/"))
    .length;

/** Made once per computer, for as long as the page is there. */
export function createLinkTransport(
  link: HostLink,
  computerId: string,
): Transport {
  const page = Math.random().toString(36).slice(2);
  let lastId = 0;
  const asked = new Map<string, Asked>();
  const followed = new Set<Followed>();
  let isConnected = false;
  let lostAt = 0;
  let givingUp: ReturnType<typeof setTimeout> | undefined;
  let frame: number | undefined;

  /** Hands on the events that are held. */
  function flush() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    for (const f of followed) {
      if (f.held.length) f.handlers.onEvents(f.held.splice(0));
    }
  }

  const nextId = () => `${page}-${++lastId}`;
  const find = () =>
    link.getState()?.computers.find((c) => c.id === computerId);
  const nameOf = () => find()?.name ?? "the computer";
  const tooOld = (code: "unknown_method" | "unknown_topic"): CallError => ({
    code,
    message: `Update AI Leash on ${nameOf()} to do this.`,
  });

  // A connection that's gone is heard of in the link's state too, and then
  // whatever wasn't sent goes over the next one.
  const send = (message: ToHost) =>
    link.send(computerId, message).catch(() => {});

  function giveUp({ message, reject }: Asked) {
    asked.delete(message.id);
    const text = `The connection to ${nameOf()} was lost.`;
    reject({ code: "no_answer", message: text } satisfies CallError);
  }

  function lose() {
    // What did come is still to be seen.
    flush();
    lostAt = Date.now();
    givingUp = setTimeout(
      () => [...asked.values()].forEach(giveUp),
      RECONNECT_WITHIN_MS,
    );
    for (const f of followed) {
      f.id = null;
      f.hasEnded = false;
    }
  }

  function askAgain() {
    clearTimeout(givingUp);
    const now = Date.now();
    // By the clock: a sleeping phone's timers stand still.
    const isBackInTime = now - lostAt <= RECONNECT_WITHIN_MS;
    for (const request of [...asked.values()]) {
      if (isBackInTime && now - request.at <= ASK_AGAIN_WITHIN_MS) {
        void send(request.message);
      } else giveUp(request);
    }
  }

  function follow(f: Followed) {
    const { topic, params } = f;
    const computer = find();
    if (!computer || !supports(computer, topic as keyof HostTopics)) {
      // Later, as if the computer said so.
      queueMicrotask(() => end(f, tooOld("unknown_topic")));
      return;
    }
    const id = nextId();
    f.id = id;
    f.sent = send({ type: "subscribe", id, topic, params });
  }

  function rest(f: Followed) {
    const { id, sent } = f;
    if (!id) return;
    f.id = null;
    // It'll be told anew.
    f.held = [];
    // After the other, or it would find nothing to end: messages go through
    // Tauri each by itself.
    void sent.then(() => send({ type: "unsubscribe", id }));
  }

  function end(f: Followed, error: unknown) {
    if (!followed.has(f) || f.hasEnded) return;
    f.hasEnded = true;
    f.id = null;
    f.handlers.onError(error);
  }

  function sync() {
    const phase = find()?.phase;
    const wasConnected = isConnected;
    isConnected = phase === "connected";
    if (wasConnected && !isConnected) lose();
    if (isConnected && !wasConnected) askAgain();
    // It won't be tried again.
    if (!phase || phase === "off" || phase === "refused") {
      [...asked.values()].forEach(giveUp);
    }
    if (!isConnected) return;
    for (const f of followed) {
      if (document.hidden) rest(f);
      else if (!f.id && !f.hasEnded) follow(f);
    }
  }

  function hold(id: string, events: unknown[]) {
    const f = [...followed].find((one) => one.id === id);
    if (!f) return;
    f.held.push(...events);
    frame ??= requestAnimationFrame(flush);
  }

  function receive(message: FromHost) {
    if (message.type === "event") {
      const { id, state, events, error } = message;
      if (events && state === undefined && !error) return hold(id, events);
    }
    // Anything else counts only after the events that came before it.
    flush();
    if (message.type === "response") {
      const { id, result, error } = message;
      const waiting = asked.get(id);
      asked.delete(id);
      if (error) waiting?.reject(error);
      else waiting?.resolve(result);
    } else if (message.type === "event") {
      const { id, state, events, error } = message;
      const f = [...followed].find((one) => one.id === id);
      if (!f) return;
      if (state !== undefined) f.handlers.onState(state);
      if (events) f.handlers.onEvents(events);
      if (error) end(f, error);
    }
  }

  link.subscribe(sync);
  link.onMessage((from, message) => {
    if (from === computerId) receive(message);
  });
  document.addEventListener("visibilitychange", sync);
  sync();

  return {
    async request(method, params, signal) {
      const computer = find();
      if (!computer || !isConnected) {
        const message = `Not connected to ${nameOf()}.`;
        throw { code: "not_connected", message } satisfies CallError;
      }
      if (!supports(computer, method as keyof HostMethods)) {
        throw tooOld("unknown_method");
      }
      const id = nextId();
      const message = { type: "request", id, method, params } as const;
      if (bytesOf(message) > MAX_MESSAGE_BYTES) {
        const text = "That's too much to send at once.";
        throw { code: "invalid_params", message: text } satisfies CallError;
      }
      const forget = () => asked.delete(id);
      signal?.addEventListener("abort", forget, { once: true });
      try {
        return await new Promise((resolve, reject) => {
          asked.set(id, { message, at: Date.now(), resolve, reject });
          void send(message);
        });
      } finally {
        signal?.removeEventListener("abort", forget);
      }
    },

    subscribe(topic, params, handlers) {
      const sent = Promise.resolve();
      const f = {
        topic,
        params,
        handlers,
        id: null,
        sent,
        hasEnded: false,
        held: [],
      };
      followed.add(f);
      sync();
      return () => {
        if (followed.delete(f)) rest(f);
      };
    },
  };
}
