import { queryClient } from "../lib/queryClient";
import { api, type PersistedMessage } from "../lib/tauriApi";
import { qk } from "./keys";

// A conversation's saved transcript, fetched by `openConversation` alongside
// its other switch round trips so `ChatPanel` mounts with the transcript
// already in hand instead of flashing an empty one while it loads. Always a
// fresh read (`staleTime: 0`) — the copy only has to survive from the switch
// to the chat stream that consumes it (`chatStreams.ts`), which then drops it; from
// there on the live `chat://` stream is the source of truth.
//
// Also started when a sidebar row is pressed (`LeftBar`), so the read is
// under way before the click lands; the switch then takes that copy if it's
// at most `PRESS_REUSE_MS` old. That's no staler than reading at the click
// already was for a chat mid-turn: its stream re-reads the transcript when
// the turn ends (`resyncOnDone` in `chatStreams.ts`).
export const PRESS_REUSE_MS = 1000;

// Whether `sessionId` already has a live chat stream (a chat kept mounted,
// `keptChats`): its transcript is already in memory and a prefetched copy
// would never be read (a stream only takes one when it's created), so the
// switch skips the read. Registered by `chatStreams.ts`, which imports the
// store and so can't be imported from it.
let hasLiveStream: (sessionId: string) => boolean = () => false;

export function setLiveStreamCheck(check: (sessionId: string) => boolean) {
  hasLiveStream = check;
}

export function needsHistoryPrefetch(sessionId: string): boolean {
  return !hasLiveStream(sessionId);
}

export function prefetchConversationHistory(
  sessionId: string,
  maxAgeMs = 0,
): Promise<PersistedMessage[]> {
  return queryClient.fetchQuery({
    queryKey: qk.conversationHistory(sessionId),
    queryFn: () => api.loadConversationHistory(sessionId),
    staleTime: maxAgeMs,
  });
}

export function getPrefetchedConversationHistory(
  sessionId: string,
): PersistedMessage[] | undefined {
  return queryClient.getQueryData<PersistedMessage[]>(
    qk.conversationHistory(sessionId),
  );
}

export function forgetPrefetchedConversationHistory(sessionId: string): void {
  queryClient.removeQueries({
    queryKey: qk.conversationHistory(sessionId),
    exact: true,
  });
}
