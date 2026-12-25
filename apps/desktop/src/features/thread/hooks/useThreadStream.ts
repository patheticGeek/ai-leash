import { useCallback, useEffect, useSyncExternalStore } from "react";
import {
  loadOlderItems,
  NEW_THREAD_STATE,
  peekThreadStream,
  reloadThread,
  retainThreadStream,
  subscribeThreadStream,
  type ThreadStreamState,
  threadStreamState,
} from "../../../data/threadStreams";

const noop = () => () => {};

// A thread's stream (`data/threadStreams.ts`): its transcript (`entries`),
// how it's doing (`info`), its error banner and the rest of what the host
// tells of it. The state lives in that module, not here, so a thread tab
// paused while hidden still gets its reply; this only reads it, and has it
// follow the thread while this is mounted.
//
// `threadId` is null for a still-unsent new thread: there's nothing to follow.
export function useThreadStream(threadId: string | null) {
  const subscribe = useCallback(
    (listener: () => void) =>
      threadId ? subscribeThreadStream(threadId, listener) : noop(),
    [threadId],
  );
  const state = useSyncExternalStore(subscribe, () =>
    threadId ? threadStreamState(threadId) : NEW_THREAD_STATE,
  );
  useEffect(() => {
    if (!threadId) return;
    return retainThreadStream(threadId, { start: true });
  }, [threadId]);

  return {
    ...state,
    // What `ThreadTranscript` takes for its older pages.
    older: {
      hasMore: state.nextCursor !== null,
      isLoading: state.isLoadingOlder,
      error: state.olderError,
      onLoad: () => {
        if (threadId) void loadOlderItems(threadId);
      },
    },
    reload: () => {
      if (threadId) reloadThread(threadId);
    },
  };
}

// One field of a thread's stream state, for a hook that needs just that
// (`useThread`'s agent mode), without starting or creating the stream:
// null until something has opened it.
export function useThreadStreamField<K extends keyof ThreadStreamState>(
  threadId: string | null,
  field: K,
): ThreadStreamState[K] | null {
  const subscribe = useCallback(
    (listener: () => void) =>
      threadId ? subscribeThreadStream(threadId, listener) : noop(),
    [threadId],
  );
  return useSyncExternalStore(subscribe, () =>
    threadId ? (peekThreadStream(threadId)?.[field] ?? null) : null,
  );
}
