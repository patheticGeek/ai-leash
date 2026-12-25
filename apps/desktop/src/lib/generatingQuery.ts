import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { qk } from "../data/keys";
import { useAppStore } from "../store";
import { useTauriEvent } from "./useTauriEvent";

export interface GeneratingState {
  active: boolean;
  // The model reacting to a finished background sub-agent on its own,
  // rather than a turn the user is actually waiting on — see
  // `run_with_cancellation`'s doc comment (`thread/agent_loop.rs`).
  autonomous: boolean;
  // When the currently-active turn actually started (frontend `Date.now()`
  // at the moment `useGeneratingListener` saw `active: true`), or `null`
  // while idle. Lets `ThreadView.tsx`'s "Working for <time>" clock anchor to
  // a value that survives that component remounting (switching away from
  // and back to a thread via `TabContentHost`'s per-switch portal key)
  // instead of resetting every time — this cache entry lives outside any
  // component's lifecycle.
  startedAtMs: number | null;
}

const IDLE: GeneratingState = {
  active: false,
  autonomous: false,
  startedAtMs: null,
};

// Per-thread turn-in-flight state, driven entirely by the backend's single
// `thread://generating` event (payload carries `threadId`) rather than any
// frontend action. Defaults to idle for a thread with no cache entry yet —
// there's no backend command to fetch a starting value from, so `queryFn`
// only ever supplies that default; real values only ever arrive via
// `useGeneratingListener`'s `setQueryData`.
//
// `staleTime`/`gcTime: Infinity` are load-bearing, not a perf tweak: this
// query's truth comes *only* from that pushed event, so TanStack Query's
// default "refetch on mount if stale" behavior is actively wrong here — for
// any turn running longer than the global default `staleTime` (30s, see
// `queryClient.ts`, routine for tool-heavy ACP turns), remounting a
// `useGenerating` observer (e.g. `ThreadView` remounting when you switch back
// to a thread) would otherwise re-run `queryFn`, which always returns
// `IDLE`, silently stomping the correct `{active: true}` back to `false`
// even though the backend never said the turn ended.
const generatingQuery = (threadId: string) => ({
  queryKey: qk.generating(threadId),
  queryFn: () => IDLE,
  staleTime: Infinity,
  gcTime: Infinity,
});

export function useGenerating(threadId: string): GeneratingState {
  return useQuery(generatingQuery(threadId)).data ?? IDLE;
}

// Of these threads, the ones with a turn running, each with when it started:
// what the board's cards show. Keeps its identity until one of them starts
// or stops (React Query shares `combine`'s result structurally).
export function useWorkingThreads(
  threadIds: string[],
): Record<string, number | null> {
  return useQueries({
    queries: threadIds.map(generatingQuery),
    combine: (results) =>
      Object.fromEntries(
        results.flatMap(({ data }, i) =>
          data?.active ? [[threadIds[i], data.startedAtMs]] : [],
        ),
      ) as Record<string, number | null>,
  });
}

// One shared `thread://generating` listener for the whole app, mounted once at
// the top level (`App.tsx`) — like `useFsChangeInvalidator`, this replaces
// what used to be a per-thread `listen()` call (`generatingListener.ts`,
// now deleted) registered lazily by `NavPanel.tsx` for every known
// thread, plus a matching one `ThreadView.submitPrompt` had to `await`
// before invoking the backend so a brand-new thread's first turn
// couldn't start emitting before its listener existed. A single always-on
// listener sidesteps that race entirely: it's alive before any prompt can
// ever be sent, for every thread, known or brand new, with no registration
// step to race against.
export function useGeneratingListener() {
  const queryClient = useQueryClient();

  useTauriEvent<{ threadId: string; active: boolean; autonomous: boolean }>(
    "thread://generating",
    (payload) => {
      const key = qk.generating(payload.threadId);
      if (!payload.active) {
        // The turn's replies are on disk now: refetch the list so the row's
        // `lastReplyAt` (the nav panel's reply age) catches up, and every
        // other thread query with it (a side thread's title, from its first
        // message or its agent, names its tab: `useThreadRow`).
        void queryClient.invalidateQueries({ queryKey: qk.threadsAll });
      }
      queryClient.setQueryData(key, {
        active: payload.active,
        autonomous: payload.autonomous,
        startedAtMs: payload.active ? Date.now() : null,
      } satisfies GeneratingState);
      // A turn starting is also what bumps the thread's sort order —
      // not merely opening/switching to it, or clicking around the nav panel
      // to look at things would keep reshuffling it.
      if (payload.active) {
        useAppStore.getState().touchThreadActivity(payload.threadId);
      }
    },
  );
}
