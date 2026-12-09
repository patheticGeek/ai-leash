import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type QueuedMessage } from "../lib/tauriApi";
import { useTauriEvent } from "../lib/useTauriEvent";
import { qk } from "./keys";

const NONE: QueuedMessage[] = [];

// A conversation's message queue, as the backend keeps it (`chat/queue.rs`):
// fetched once, then replaced by every `chat://queue` for it — the backend
// sends one after each change, including the ones it makes itself when it
// sends the head at a turn's end.
export function useQueuedMessages(sessionId: string | null): QueuedMessage[] {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: qk.queuedMessages(sessionId ?? ""),
    queryFn: () => api.listQueuedMessages(sessionId ?? ""),
    enabled: sessionId !== null,
  });
  useTauriEvent<{ sessionId: string; messages: QueuedMessage[] }>(
    "chat://queue",
    (payload) =>
      queryClient.setQueryData(
        qk.queuedMessages(payload.sessionId),
        payload.messages,
      ),
  );
  return (sessionId && query.data) || NONE;
}
