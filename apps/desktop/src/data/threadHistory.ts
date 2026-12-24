import type { PersistedMessage } from "@ai-leash/core/types";
import { host } from "../lib/hostApi";
import { queryClient } from "../lib/queryClient";
import { qk } from "./keys";

// A thread's saved transcript, fetched by `openThread` alongside
// its other switch round trips so `ThreadView` mounts with the transcript
// already in hand instead of flashing an empty one while it loads. Always a
// fresh read (`staleTime: 0`) — the copy only has to survive from the switch
// to the thread stream that consumes it (`threadStreams.ts`), which then drops it; from
// there on the live `thread://` stream is the source of truth.
//
// Also started when a nav panel row is pressed (`app/navRows.tsx`), so the read is
// under way before the click lands; the switch then takes that copy if it's
// at most `PRESS_REUSE_MS` old. That's no staler than reading at the click
// already was for a thread mid-turn: its stream re-reads the transcript when
// the turn ends (`resyncOnDone` in `threadStreams.ts`).
export const PRESS_REUSE_MS = 1000;

// Whether `threadId` already has a live thread stream (a thread kept mounted,
// `keptThreads`): its transcript is already in memory and a prefetched copy
// would never be read (a stream only takes one when it's created), so the
// switch skips the read. Registered by `threadStreams.ts`, which imports the
// store and so can't be imported from it.
let hasLiveStream: (threadId: string) => boolean = () => false;

export function setLiveStreamCheck(check: (threadId: string) => boolean) {
  hasLiveStream = check;
}

export function needsHistoryPrefetch(threadId: string): boolean {
  return !hasLiveStream(threadId);
}

export function prefetchThreadHistory(
  threadId: string,
  maxAgeMs = 0,
): Promise<PersistedMessage[]> {
  return queryClient.fetchQuery({
    queryKey: qk.threadHistory(threadId),
    queryFn: async () => (await host.threads.loadHistory(threadId)).messages,
    staleTime: maxAgeMs,
  });
}

export function getPrefetchedThreadHistory(
  threadId: string,
): PersistedMessage[] | undefined {
  return queryClient.getQueryData<PersistedMessage[]>(
    qk.threadHistory(threadId),
  );
}

export function forgetPrefetchedThreadHistory(threadId: string): void {
  queryClient.removeQueries({
    queryKey: qk.threadHistory(threadId),
    exact: true,
  });
}
