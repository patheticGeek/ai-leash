import type { QueueItem } from "@ai-leash/core/host";
import { useQuery } from "@tanstack/react-query";
import { host } from "../lib/hostApi";
import { queryClient } from "../lib/queryClient";
import { useTauriEvent } from "../lib/useTauriEvent";
import { qk } from "./keys";

const NONE: QueueItem[] = [];

// A thread's message queue, as the backend keeps it (`thread/queue.rs`):
// fetched once, then kept current by `useQueuedMessagesListener`.
export function useQueuedMessages(threadId: string | null): QueueItem[] {
  const query = useQuery({
    queryKey: qk.queuedMessages(threadId ?? ""),
    queryFn: () => host.compose.listQueue(threadId ?? ""),
    enabled: threadId !== null,
  });
  return (threadId && query.data) || NONE;
}

// `thread://queue` carries a thread's whole queue after each change, including
// the ones the backend makes itself when it sends the head at a turn's end.
// Mounted once in `GlobalSubscriptions`, not with the message box: that stops
// listening while its tab is hidden (`pauseWhenHidden`), and a message sent
// meanwhile would stay in the list, with nothing left to remove.
export function useQueuedMessagesListener() {
  useTauriEvent<{ threadId: string; messages: QueueItem[] }>(
    "thread://queue",
    ({ threadId, messages }) => {
      queryClient.setQueryData(qk.queuedMessages(threadId), messages);
    },
  );
}
