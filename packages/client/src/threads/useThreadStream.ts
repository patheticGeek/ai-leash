import { useCallback, useEffect, useSyncExternalStore } from "react";
import {
  NEW_THREAD_STATE,
  type ThreadStreamState,
  type ThreadStreams,
} from "./threadStreams";

const noop = () => () => {};

// A thread's stream (`threadStreams.ts`): its transcript (`entries`), how it's
// doing (`info`), its error banner and the rest of what the host tells of it.
// The state lives in `streams`, not here, so a view paused while hidden still
// gets its reply; this only reads it, and has it follow the thread while this is
// mounted.
//
// `threadId` is null for a still-unsent new thread: there's nothing to follow.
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
    // What `ThreadTranscript` in `@ai-leash/ui` takes for its older pages.
    older: {
      hasMore: state.nextCursor !== null,
      isLoading: state.isLoadingOlder,
      error: state.olderError,
      onLoad: () => {
        if (threadId) void streams.loadOlder(threadId);
      },
    },
    reload: () => {
      if (threadId) streams.reload(threadId);
    },
  };
}

// One field of a thread's stream state, for what needs just that, without
// starting or creating the stream: null until something has opened it.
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
