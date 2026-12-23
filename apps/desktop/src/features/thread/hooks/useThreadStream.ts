import type { EntriesUpdate, PanelEntry } from "@ai-leash/core/transcript";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { api } from "../../../lib/tauriApi";
import {
  clearAcpRestoreFailed,
  NEW_THREAD_STATE,
  peekThreadStream,
  reloadThreadHistory,
  retainThreadStream,
  setThreadStreamEntries,
  setThreadStreamUsage,
  subscribeThreadStream,
  type ThreadStreamState,
  threadStreamState,
} from "../threadStreams";

const noop = () => () => {};

// A thread's view of its stream (`threadStreams.ts`): its transcript
// (`entries`), token usage, system prompt, error banner and the rest of what
// the `thread://{threadId}/...` events drive. The state lives in that module,
// not here, so a thread tab paused while hidden still gets its reply; this
// only reads it, and starts the stream while the thread is mounted. Doesn't
// own whether a turn is in flight (`sending` in `ThreadView.tsx` is derived
// from backend-global state, not from this stream).
//
// `threadId` is null for a still-unsent new thread: nothing to load or
// listen to. When its first message gives it an id, `ThreadView` starts its
// stream (`startNewThreadStream`) and the listeners attach once this hook
// sees the id — `whenThreadStreamListening` is how the send waits for that.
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

  const rateLimit = state.rateLimit;
  return {
    ...state,
    setEntries: (update: PanelEntry[] | EntriesUpdate) => {
      if (threadId) setThreadStreamEntries(threadId, update);
    },
    setUsage: (usage: ThreadStreamState["usage"]) => {
      if (threadId) setThreadStreamUsage(threadId, usage);
    },
    reloadHistory: () => {
      if (threadId) reloadThreadHistory(threadId);
    },
    clearAcpRestoreFailed: () => {
      if (threadId) clearAcpRestoreFailed(threadId);
    },
    rateLimit,
    autoResumeArmed: rateLimit?.armed ?? false,
    armAutoResume: () =>
      threadId ? api.armRateLimitResume(threadId) : Promise.resolve(),
    resumeRateLimitNow: () =>
      threadId ? api.resumeRateLimitNow(threadId) : Promise.resolve(),
    dismissRateLimit: () =>
      threadId ? api.dismissRateLimitResume(threadId) : Promise.resolve(),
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
