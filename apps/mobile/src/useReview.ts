import { useReviewComments } from "@ai-leash/client/review";
import { useState } from "react";
import { changeDraft, type Draft, readDraft } from "./drafts";
import { codeOf, explainSending } from "./errors";
import type { ThreadHost } from "./host/threadHosts";

/** The comments left on a thread's checkout, here or elsewhere, and sending
 * them, with what's in its message box as a note. `threadId`: null for none. */
export function useReview({
  host,
  threadId,
  draftKey,
  onError,
}: {
  host: ThreadHost;
  threadId: string | null;
  draftKey: string;
  onError: (error: string | null) => void;
}) {
  const { drafts, send } = host.reviews;
  const { comments } = useReviewComments(drafts, threadId);
  const [isSending, setIsSending] = useState(false);
  return {
    comments,
    isSending,
    onDelete: (id: string) => {
      if (!threadId) return;
      drafts.remove(threadId, [id]).catch((e) => onError(explainSending(e)));
    },
    send: async (onSent?: () => void) => {
      if (!threadId || isSending) return;
      const { text, attachments } = readDraft(draftKey);
      setIsSending(true);
      onError(null);
      const sent = attachments.map((a) => a.id);
      const error = await send(threadId, {
        note: text.trim(),
        attachments: sent,
      }).then(
        () => null,
        (e: unknown) => {
          if (codeOf(e) !== "not_found") return explainSending(e);
          drafts.reload(threadId);
          return "Some of these comments were sent or deleted meanwhile. Look again before you send them.";
        },
      );
      setIsSending(false);
      if (error) return onError(error);
      // What was written since stays.
      changeDraft(draftKey, (now: Draft) => ({
        text: now.text === text ? "" : now.text,
        attachments: now.attachments.filter((a) => !sent.includes(a.id)),
      }));
      onSent?.();
    },
  };
}
