import type { Attachment } from "@ai-leash/core/types";
import { useQueuedMessages } from "../../../data/queuedMessages";
import { host } from "../../../lib/hostApi";
import type { ThreadBackend } from "../threadBackend";

// The open thread's view of its thread's queue. The queue itself — and
// sending its head when a turn ends, thread on screen or not — is the
// backend's (`thread/queue.rs`); this only lists it and calls its commands.
export function useMessageQueue(
  threadId: string | null,
  backend: ThreadBackend,
  onError: (message: string | null) => void,
) {
  const queued = useQueuedMessages(threadId);
  const report = (e: unknown) => onError(String(e));
  return {
    queued,
    enqueue: (text: string, attachments: Attachment[]) => {
      if (threadId) backend.queue(threadId, text, attachments).catch(report);
    },
    remove: (id: number) => {
      if (threadId) host.compose.removeQueued({ threadId, id }).catch(report);
    },
    sendNow: (id: number) => {
      if (threadId) host.compose.sendQueuedNow({ threadId, id }).catch(report);
    },
  };
}
