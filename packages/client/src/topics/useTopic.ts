import type { HostTopics } from "@ai-leash/core/types";
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { type Told, type TopicStore, topicKey } from "./topicStore";
import type { KeptTopic } from "./topics";

const NOTHING: Told<never> = {};
const noop = () => () => {};

/** What the host tells of a topic, followed while this is mounted. Null params:
 * nothing to follow, as when the host doesn't have it. */
export function useTopic<Name extends keyof HostTopics, Value>(
  store: TopicStore,
  topic: KeptTopic<Name, Value>,
  params: HostTopics[Name]["params"] | null,
): Told<Value> & { retry: () => void } {
  const key = params && topicKey(topic.name, params);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` says when they're others
  const same = useMemo(() => params, [key]);
  const subscribe = useCallback(
    (listener: () => void) =>
      same ? store.subscribe(topic, same, listener) : noop(),
    [store, topic, same],
  );
  const told = useSyncExternalStore(subscribe, () =>
    same ? store.read(topic, same) : NOTHING,
  );
  useEffect(() => {
    if (same) return store.hold(topic, same);
  }, [store, topic, same]);
  return {
    ...told,
    retry: () => {
      if (same) store.retry(topic, same);
    },
  };
}
