import type { MentionThread } from "@ai-leash/core/host";
import type { ThreadSummary } from "@ai-leash/core/types";
import {
  type UseQueryResult,
  useQueries,
  useQuery,
} from "@tanstack/react-query";
import { host } from "../lib/hostApi";
import { queryClient } from "../lib/queryClient";
import { useTauriEvent } from "../lib/useTauriEvent";
import { qk } from "./keys";

export type { ThreadSummary };

// Every top-level thread across every known project — the nav panel's
// own scope. Kept live by `useThreadsListener` (mounted once in
// `App.tsx`, like `useGeneratingListener`/`useFsChangeInvalidator`) reacting
// to the backend's `thread://changed` event; nothing else invalidates
// or refetches this query. Inherits the global 30s `staleTime`
// (`queryClient.ts`) rather than `Infinity` — not every write path has a
// live signal yet (a turn's own `save_message` upsert rides `thread://
// generating`'s `active: true` as a proxy, not its own event; see
// `PLAN.md`'s cache-lifetime note).
export function useThreads(): ThreadSummary[] {
  const { data } = useQuery({
    queryKey: qk.threads,
    queryFn: listThreads,
  });
  return data ?? [];
}

// The threads the composer's `@` picker offers in thread `threadId`: its
// project's top-level threads and its own side threads, never itself
// (`list_mention_threads`). Kept live with the list by `useThreadsListener`.
// A new thread has no id to ask with yet: it gets the threads of
// `projectRoot` (null: those without a project) from the list.
export function useMentionThreads(
  threadId: string | null,
  projectRoot: string | null,
  enabled: boolean,
): MentionThread[] {
  const threads = useThreads();
  const { data } = useQuery({
    queryKey: qk.mentionThreads(threadId ?? ""),
    queryFn: () => host.compose.listMentionThreads(threadId ?? ""),
    enabled: enabled && !!threadId,
  });
  if (!threadId) return threads.filter((t) => t.projectRoot === projectRoot);
  return data ?? [];
}

// One thread's row by id, hidden or not, for a thread the list leaves out
// (a side thread, for its tab's title). Kept live with the list by
// `useThreadsListener` and a turn's end (`useGeneratingListener`).
export function useThreadRow(
  threadId: string | null | undefined,
): ThreadSummary | null | undefined {
  const { data } = useQuery({
    queryKey: qk.threadRow(threadId ?? ""),
    queryFn: () => host.threads.get(threadId ?? ""),
    enabled: !!threadId,
  });
  return data;
}

const combineRows = (queries: UseQueryResult<ThreadSummary | null>[]) =>
  queries.map((q) => q.data);

// `useThreadRow` for several threads, in `threadIds`' order.
export function useThreadRows(
  threadIds: readonly string[],
): (ThreadSummary | null | undefined)[] {
  return useQueries({
    queries: threadIds.map((id) => ({
      queryKey: qk.threadRow(id),
      queryFn: () => host.threads.get(id),
    })),
    combine: combineRows,
  });
}

// Whether the list has loaded at least once, so a thread missing from
// it is gone (deleted) rather than not fetched yet.
export function useThreadsLoaded(): boolean {
  const { isSuccess } = useQuery({
    queryKey: qk.threads,
    queryFn: listThreads,
  });
  return isSuccess;
}

// Selects one thread out of the same list query — never a second
// fetch (see PLAN.md's Phase 3 note on why there's no separate
// `["thread", id]` key yet).
export function useThreadSummary(
  id: string | null | undefined,
): ThreadSummary | undefined {
  const threads = useThreads();
  return id ? threads.find((c) => c.id === id) : undefined;
}

// For code outside React (`threadSlice.ts`'s actions are plain
// functions, not hooks) that needs the current list synchronously. Falls
// back to `[]` rather than throwing (unlike `preferences.ts`'s
// `getPreferences`) — this query isn't seeded before first render the way
// preferences are, so reading it early is an expected, harmless case here.
export function getThreads(): ThreadSummary[] {
  return queryClient.getQueryData<ThreadSummary[]>(qk.threads) ?? [];
}

// Non-React equivalent of a mutation's optimistic `setQueryData` —
// `threadSlice.ts`'s actions call this directly instead of Zustand's
// `set()` for the fields that moved here.
export function setThreads(
  updater: (prev: ThreadSummary[]) => ThreadSummary[],
): void {
  queryClient.setQueryData<ThreadSummary[]>(qk.threads, (old) =>
    updater(old ?? []),
  );
}

// Awaits a real fetch and returns the resolved list — `threadSlice.ts`'s
// `loadAllThreads`/`initializeStartupThread` need this synchronously
// (deciding which project to restore, etc.), not just a query subscription.
// Shares the in-flight request with anything else already fetching this key.
export function fetchThreads(): Promise<ThreadSummary[]> {
  return queryClient.fetchQuery({
    queryKey: qk.threads,
    queryFn: listThreads,
  });
}

// Like `fetchThreads`, but always goes to the backend — for a caller
// that just created a row there and needs to see it.
export function refreshThreads(): Promise<ThreadSummary[]> {
  return queryClient.fetchQuery({
    queryKey: qk.threads,
    queryFn: listThreads,
    staleTime: 0,
  });
}

// Rows inserted client-side ahead of the backend having them
// (`insertThread`, for a thread's first send). A refetch — any
// `thread://changed` invalidation — can land between that insert and
// the first `save_message` creating the real row; without this the new
// thread would drop out of the nav panel until the next refetch. Each entry is
// dropped as soon as a fetch returns its id (or it's deleted). Merging here
// rather than `cancelQueries` before the insert: a cancelled fetch reverts
// the cache asynchronously, which would wipe the insert anyway.
const pendingInserts = new Map<string, ThreadSummary>();

async function listThreads(): Promise<ThreadSummary[]> {
  const rows = await host.threads.list();
  for (const row of rows) pendingInserts.delete(row.id);
  return pendingInserts.size ? [...pendingInserts.values(), ...rows] : rows;
}

// Adds a thread the backend doesn't have yet — see `pendingInserts`.
export function insertThread(row: ThreadSummary): void {
  pendingInserts.set(row.id, row);
  setThreads((prev) =>
    prev.some((c) => c.id === row.id) ? prev : [row, ...prev],
  );
}

export function removeThread(id: string): void {
  pendingInserts.delete(id);
  setThreads((prev) => prev.filter((c) => c.id !== id));
}

// The one way to change a single listed thread in place.
export function patchThread(
  id: string,
  patch: (c: ThreadSummary) => ThreadSummary,
): void {
  setThreads((prev) =>
    prev.some((c) => c.id === id)
      ? prev.map((c) => (c.id === id ? patch(c) : c))
      : prev,
  );
}

// One shared `thread://changed` listener for the whole app — see
// `useGeneratingListener`'s doc comment (`generatingQuery.ts`) for why one
// always-mounted listener beats a per-thread one (the exact bug class
// the thread stream's two old sub-agent fixes were about). Every reason
// invalidates the whole list, since the payload carries no new value to
// `setQueryData` with. `onDeleted` hears of a deleted one first, while it's
// still listed: it may be on screen here.
export function useThreadsListener(onDeleted: (threadId: string) => void) {
  useTauriEvent<{ threadId: string; reason: string }>(
    "thread://changed",
    ({ threadId, reason }) => {
      if (reason === "deleted") onDeleted(threadId);
      void queryClient.invalidateQueries({ queryKey: qk.threadsAll });
    },
  );
}
