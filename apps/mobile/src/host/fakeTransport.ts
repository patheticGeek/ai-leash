import type { RemoteTransport } from "./remoteTransport";

/** A computer's end of the channel for tests: `results` by method, and
 * `emit`/`reconnect` for what it sends by itself. */
export function createFakeTransport(
  results: Record<string, (params: object) => unknown>,
) {
  const topics = new Map<
    string,
    Set<{ onEvent: (payload: unknown) => void; onMissed: () => void }>
  >();
  const transport: RemoteTransport = {
    request: async (method, params) => {
      const answer = results[method];
      if (!answer) throw new Error(`Unknown method: ${method}`);
      return answer(params);
    },
    subscribe: (topic, onEvent, onMissed) => {
      const set = topics.get(topic) ?? new Set();
      const listener = { onEvent, onMissed };
      topics.set(topic, set.add(listener));
      return {
        ready: Promise.resolve(),
        close: () => set.delete(listener),
      };
    },
  };
  return {
    transport,
    emit: (topic: string, payload: unknown) => {
      for (const { onEvent } of topics.get(topic) ?? []) onEvent(payload);
    },
    reconnect: () => {
      for (const set of topics.values()) {
        for (const { onMissed } of set) onMissed();
      }
    },
    /** The topics something listens to. */
    subscribed: () =>
      [...topics].flatMap(([topic, set]) => (set.size > 0 ? [topic] : [])),
  };
}
