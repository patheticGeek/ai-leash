import type { EntriesUpdate, PanelEntry } from "@ai-leash/core/transcript";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import {
  NEW_THREAD_STATE,
  type ThreadStreamState,
  type ThreadStreams,
} from "./threadStreams";

const noop = () => () => {};

// A component's view of a thread's stream (`threadStreams.ts`): its transcript
// (`entries`), token usage, system prompt, error banner and the rest of what
// the `thread://{threadId}/...` events drive. The state lives in that module,
// not here, so a thread tab paused while hidden still gets its reply; this
// only reads it, and starts the stream while the thread is mounted. Doesn't
// own whether a turn is in flight: the app knows that from the host.
//
// `threadId` is null for a still-unsent new thread: nothing to load or
// listen to. When its first message gives it an id, the app starts its
// stream (`streams.startNew`) and the listeners attach once this hook sees
// the id — `streams.whenListening` is how the send waits for that.
export function useThreadStream(
  streams: ThreadStreams,
  threadId: string | null,
) {
  const subscribe = useCallback(
    (listener: () => void) =>
      threadId ? streams.subscribe(threadId, listener) : noop(),
    [streams, threadId],
  );
  const state = useSyncExternalStore(subscribe, () =>
    threadId ? streams.getState(threadId) : NEW_THREAD_STATE,
  );
  useEffect(() => {
    if (!threadId) return;
    return streams.retain(threadId, { start: true });
  }, [streams, threadId]);

  return {
    ...state,
    setEntries: (update: PanelEntry[] | EntriesUpdate) => {
      if (threadId) streams.setEntries(threadId, update);
    },
    setUsage: (usage: ThreadStreamState["usage"]) => {
      if (threadId) streams.setUsage(threadId, usage);
    },
    reloadHistory: () => {
      if (threadId) streams.reloadHistory(threadId);
    },
    loadOlder: () => {
      if (threadId) streams.loadOlder(threadId);
    },
    clearAcpRestoreFailed: () => {
      if (threadId) streams.clearAcpRestoreFailed(threadId);
    },
  };
}

// One field of a thread's stream state, for a hook that needs just that (the
// desktop's agent mode), without starting or creating the stream: null until
// something has opened it.
export function useThreadStreamField<K extends keyof ThreadStreamState>(
  streams: ThreadStreams,
  threadId: string | null,
  field: K,
): ThreadStreamState[K] | null {
  const subscribe = useCallback(
    (listener: () => void) =>
      threadId ? streams.subscribe(threadId, listener) : noop(),
    [streams, threadId],
  );
  return useSyncExternalStore(subscribe, () =>
    threadId ? (streams.peek(threadId)?.[field] ?? null) : null,
  );
}
