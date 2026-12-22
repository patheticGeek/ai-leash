import type { QueuedMessage } from "@ai-leash/core/types";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/tauriApi";
import { useTauriEvent } from "../lib/useTauriEvent";
import { qk } from "./keys";

const NONE: QueuedMessage[] = [];

// A thread's message queue, as the backend keeps it (`thread/queue.rs`):
// fetched once, then replaced by every `thread://queue` for it — the backend
// sends one after each change, including the ones it makes itself when it
// sends the head at a turn's end.
export function useQueuedMessages(threadId: string | null): QueuedMessage[] {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: qk.queuedMessages(threadId ?? ""),
    queryFn: () => api.listQueuedMessages(threadId ?? ""),
    enabled: threadId !== null,
  });
  useTauriEvent<{ threadId: string; messages: QueuedMessage[] }>(
    "thread://queue",
    (payload) =>
      queryClient.setQueryData(
        qk.queuedMessages(payload.threadId),
        payload.messages,
      ),
  );
  return (threadId && query.data) || NONE;
}
