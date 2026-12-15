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
