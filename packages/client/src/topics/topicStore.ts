import type { HostCallError, HostClient } from "@ai-leash/core/host";
import type { HostMethods, HostTopics } from "@ai-leash/core/types";
import type { KeptTopic } from "./topics";

// What one host tells of its topics, kept outside React: several places on
// screen follow a topic once between them, for as long as one of them shows
// it, and what the host told last stays for the next. An open thread has a
// store of its own (`threads/threadStreams.ts`).

type Name = keyof HostTopics;
type Params<N extends Name> = HostTopics[N]["params"];

/** What the host told last, and why it no longer tells if it can't. */
export interface Told<Value> {
  value?: Value;
  error?: HostCallError;
}

export interface TopicStore {
  /** The same object until something is told, for `useSyncExternalStore`. */
  read: <N extends Name, V>(
    topic: KeptTopic<N, V>,
    params: Params<N>,
  ) => Told<V>;
  subscribe: <N extends Name, V>(
    topic: KeptTopic<N, V>,
    params: Params<N>,
    listener: () => void,
  ) => () => void;
  /** Follows it until what this returns is called. */
  hold: <N extends Name, V>(
    topic: KeptTopic<N, V>,
    params: Params<N>,
  ) => () => void;
  /** Asks again, once it couldn't be told. */
  retry: <N extends Name, V>(topic: KeptTopic<N, V>, params: Params<N>) => void;
  /** With what the host answered meanwhile, such as another page. Nothing
   * while it hasn't told of it. */
  update: <N extends Name, V>(
    topic: KeptTopic<N, V>,
    params: Params<N>,
    change: (value: V) => V,
  ) => void;
}

interface Entry {
  told: Told<unknown>;
  holders: number;
  /** Null while it isn't followed. */
  stop: (() => void) | null;
  listeners: Set<() => void>;
}

const NOTHING: Told<never> = {};

export const topicKey = (name: string, params: object): string =>
  `${name} ${JSON.stringify(params)}`;

/** An app has one of these per host it talks to. */
export function createTopicStore(
  host: HostClient<HostMethods, HostTopics>,
): TopicStore {
  const entries = new Map<string, Entry>();

  function entryOf(name: string, params: object): Entry {
    const key = topicKey(name, params);
    const known = entries.get(key);
    if (known) return known;
    const listeners = new Set<() => void>();
    const added = { told: NOTHING, holders: 0, stop: null, listeners };
    entries.set(key, added);
    return added;
  }

  function tell(entry: Entry, told: Told<unknown>) {
    entry.told = told;
    for (const listener of entry.listeners) listener();
  }

  function follow<N extends Name, V>(
    { name, begin, next }: KeptTopic<N, V>,
    params: Params<N>,
    entry: Entry,
  ) {
    const now = () => entry.told.value as V | undefined;
    entry.stop = host.subscribe(name, params as never, {
      onState: (state) =>
        tell(entry, {
          value: begin(state as HostTopics[N]["state"], now()),
        }),
      onEvents: (events) => {
        const value = now();
        if (value === undefined) return;
        tell(entry, {
          value: next(value, events as HostTopics[N]["event"][]),
        });
      },
      onError: (error) => tell(entry, { ...entry.told, error }),
    });
  }

  return {
    read: <N extends Name, V>({ name }: KeptTopic<N, V>, params: Params<N>) =>
      (entries.get(topicKey(name, params))?.told ?? NOTHING) as Told<V>,

    subscribe({ name }, params, listener) {
      const { listeners } = entryOf(name, params);
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    hold(topic, params) {
      const entry = entryOf(topic.name, params);
      entry.holders++;
      if (!entry.stop) follow(topic, params, entry);
      return () => {
        entry.holders--;
        // Another may be about to show it, as on the way to another screen.
        queueMicrotask(() => {
          if (entry.holders > 0) return;
          entry.stop?.();
          entry.stop = null;
        });
      };
    },

    retry(topic, params) {
      const entry = entryOf(topic.name, params);
      if (!entry.stop) return;
      entry.stop();
      tell(entry, NOTHING);
      follow(topic, params, entry);
    },

    update<N extends Name, V>(
      { name }: KeptTopic<N, V>,
      params: Params<N>,
      change: (value: V) => V,
    ) {
      const entry = entryOf(name, params);
      const { value } = entry.told as Told<V>;
      if (value === undefined) return;
      tell(entry, { ...entry.told, value: change(value) });
    },
  };
}
