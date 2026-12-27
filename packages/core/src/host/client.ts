// The host API's client: what an app asks of the AI Leash that runs the
// threads, by the names in `types/generated/host.ts`. How a message gets there
// is a `Transport`: Tauri's IPC in the desktop's window.

import type {
  ErrorCode,
  HostError,
  HostMethods,
  HostTopics,
} from "../types/generated/host.ts";

// Core has no DOM types; a browser's `AbortSignal` is one of these.
export interface StopSignal {
  readonly aborted: boolean;
  readonly reason?: unknown;
  addEventListener(
    type: "abort",
    listener: () => void,
    options?: { once?: boolean },
  ): void;
  removeEventListener(type: "abort", listener: () => void): void;
}

export interface TopicHandlers<State, Event> {
  // How it is: first of all, and again whenever the host starts over instead
  // of telling every change. It replaces everything heard so far.
  onState: (state: State) => void;
  // What happened since, in order. One of a type this app doesn't know is a
  // newer host's: ignore it.
  onEvents: (events: Event[]) => void;
  // The host stopped telling. Nothing comes after this.
  onError?: (error: HostCallError) => void;
}

// Carries messages to a host and back. Its answers and errors are the host's
// as they came: `createHostClient` gives them their types.
export interface Transport {
  request(
    method: string,
    params: object,
    signal?: StopSignal,
  ): Promise<unknown>;
  // Returns what ends it.
  subscribe(
    topic: string,
    params: object,
    handlers: {
      onState: (state: unknown) => void;
      onEvents: (events: unknown[]) => void;
      onError: (error: unknown) => void;
    },
  ): () => void;
}

type Methods = Record<never, { params: object; result: unknown }>;
type Topics = Record<never, { params: object; state: unknown; event: unknown }>;
type Params<Entry> = Entry extends { params: infer P extends object }
  ? P
  : never;
type Of<Entry, Key extends PropertyKey> =
  Entry extends Record<Key, infer T> ? T : never;

export interface HostClient<M extends Methods, T extends Topics> {
  // Rejects with a `HostCallError` when the host says no, and with the
  // signal's reason once that says stop. The host may still do it then.
  request<Name extends keyof M & string>(
    method: Name,
    params: Params<M[Name]>,
    signal?: StopSignal,
  ): Promise<Of<M[Name], "result">>;
  // Follows a topic until the function it returns is called.
  subscribe<Name extends keyof T & string>(
    topic: Name,
    params: Params<T[Name]>,
    handlers: TopicHandlers<Of<T[Name], "state">, Of<T[Name], "event">>,
  ): () => void;
}

// Why the host didn't do something. `String(error)` is the message alone,
// which is how the apps show one.
export class HostCallError extends Error {
  readonly code: ErrorCode;
  // What the method says about it, if it does.
  readonly data?: unknown;

  constructor({ code, message, data }: HostError) {
    super(message);
    this.name = "HostCallError";
    this.code = code;
    this.data = data;
  }

  override toString(): string {
    return this.message;
  }
}

function isHostError(error: unknown): error is HostError {
  const { code, message } = (error ?? {}) as Partial<HostError>;
  return typeof code === "string" && typeof message === "string";
}

function callError(error: unknown): HostCallError {
  if (error instanceof HostCallError) return error;
  if (isHostError(error)) return new HostCallError(error);
  // The transport's own.
  const message = error instanceof Error ? error.message : String(error);
  return new HostCallError({ code: "internal", message });
}

function until<T>(signal: StopSignal, work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    signal.addEventListener("abort", stop, { once: true });
    const done = () => signal.removeEventListener("abort", stop);
    work.then(resolve, reject).finally(done);
  });
}

// `M` and `T`: the methods and topics this caller has. The desktop adds the
// ones of its own (`@ai-leash/core/host-local`).
export function createHostClient<
  M extends Methods = HostMethods,
  T extends Topics = HostTopics,
>(transport: Transport): HostClient<M, T> {
  return {
    async request(method, params, signal) {
      if (signal?.aborted) throw signal.reason;
      const answer = transport
        .request(method, params, signal)
        .catch((error: unknown) => {
          throw callError(error);
        });
      type Result = Of<M[typeof method], "result">;
      return (await (signal ? until(signal, answer) : answer)) as Result;
    },
    subscribe(topic, params, handlers) {
      return transport.subscribe(topic, params, {
        onState: (state) =>
          handlers.onState(state as Of<T[typeof topic], "state">),
        onEvents: (events) =>
          handlers.onEvents(events as Of<T[typeof topic], "event">[]),
        onError: (error) => handlers.onError?.(callError(error)),
      });
    },
  };
}
