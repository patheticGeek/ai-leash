import { useQueuedMessages } from "../../../data/queuedMessages";
import { type Attachment, api } from "../../../lib/tauriApi";
import type { ChatBackend } from "../chatBackend";

// The open chat's view of its conversation's queue. The queue itself — and
// sending its head when a turn ends, chat on screen or not — is the
// backend's (`chat/queue.rs`); this only lists it and calls its commands.
export function useMessageQueue(
  sessionId: string | null,
  backend: ChatBackend,
  onError: (message: string | null) => void,
) {
  const queued = useQueuedMessages(sessionId);
  const report = (e: unknown) => onError(String(e));
  return {
    queued,
    enqueue: (text: string, attachments: Attachment[]) => {
      if (sessionId) backend.queue(sessionId, text, attachments).catch(report);
    },
    remove: (id: number) => {
      api.removeQueuedMessage(id).catch(report);
    },
    sendNow: (id: number) => {
      api.sendQueuedMessageNow(id).catch(report);
    },
  };
}
