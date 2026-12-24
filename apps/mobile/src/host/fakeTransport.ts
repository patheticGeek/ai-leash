import type {
  RemoteMethod,
  RemoteMethods,
  RemoteTopic,
  ThreadTopicEvent,
} from "@ai-leash/core/remote";
import type { RemoteTransport } from "./remoteTransport";

type Answers = {
  [M in RemoteMethod]?: (
    params: RemoteMethods[M]["params"],
  ) => RemoteMethods[M]["result"];
};

/** A computer's end of the channel for tests: `answers` by method, and
 * `emit`/`reconnect` for what it sends by itself. */
export function createFakeTransport(answers: Answers) {
  const topics = new Map<
    string,
    Set<{ onEvent: (event: ThreadTopicEvent) => void; onMissed: () => void }>
  >();
  const transport: RemoteTransport = {
    request: async (method, params) => {
      const answer = answers[method];
      if (!answer) throw new Error(`Unknown method: ${method}`);
      return answer(params);
    },
    subscribe: (topic, onEvent, onMissed) => {
      const set = topics.get(topic) ?? new Set();
      const listener = {
        onEvent: onEvent as (event: ThreadTopicEvent) => void,
        onMissed,
      };
      topics.set(topic, set.add(listener));
      return {
        ready: Promise.resolve(),
        close: () => set.delete(listener),
      };
    },
  };
  return {
    transport,
    emit: (topic: RemoteTopic, event: ThreadTopicEvent) => {
      for (const { onEvent } of topics.get(topic) ?? []) onEvent(event);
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
