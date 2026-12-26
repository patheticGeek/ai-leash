import { giveBack } from "@ai-leash/client/compose";
import { REVIEW_COMMENTS, useTopic } from "@ai-leash/client/topics";
import { HostCallError, NO_DRAFT } from "@ai-leash/core/host";
import type { ReviewComment } from "@ai-leash/core/types";
import { useState } from "react";
import { explain } from "./errors";
import type { ComputerHost } from "./link/computerHosts";

const NONE: ReviewComment[] = [];

const whyNotSent = (e: unknown) =>
  e instanceof HostCallError && e.code === "not_found"
    ? "Some of these comments were sent or deleted meanwhile. Look again before you send them."
    : explain(e);

/** The comments left on a thread's checkout, here or elsewhere, and sending
 * them, with what's in its message box as a note. `threadId`: null for none. */
export function useReview({
  computer: { host, topics, drafts, messageIds },
  threadId,
  onError,
}: {
  computer: ComputerHost;
  threadId: string | null;
  onError: (error: string) => void;
}) {
  const of = threadId === null ? null : { threadId };
  const comments = useTopic(topics, REVIEW_COMMENTS, of).value ?? NONE;
  const [isSending, setIsSending] = useState(false);
  return {
    comments,
    isSending,
    /** Gone at once, and back if the computer says no. */
    onDelete: (id: string) => {
      if (!of) return;
      const before = topics.read(REVIEW_COMMENTS, of).value;
      topics.update(REVIEW_COMMENTS, of, (all) =>
        all.filter((c) => c.id !== id),
      );
      const after = topics.read(REVIEW_COMMENTS, of).value;
      const params = { ...of, commentIds: [id] };
      host.request("review.delete_comments", params).catch((e) => {
        // Unless the computer has told of them since.
        if (before && topics.read(REVIEW_COMMENTS, of).value === after) {
          topics.update(REVIEW_COMMENTS, of, () => before);
        }
        onError(explain(e));
      });
    },
    /** `ready`: what has to be done on the computer first. */
    send: (ready: () => Promise<unknown> = () => Promise.resolve()) => {
      if (!of || isSending || comments.length === 0) {
        return Promise.resolve(false);
      }
      const message = drafts.read(of);
      const sent = {
        text: message.text.trim(),
        attachments: message.attachments.map((a) => a.id),
        commentIds: comments.map((c) => c.id),
      };
      const clientId = messageIds.of(of.threadId, sent);
      const params = { ...of, clientId, ...sent };
      setIsSending(true);
      // What's written from here on is for the next one.
      drafts.change(of, () => NO_DRAFT);
      return ready()
        .then(() => host.request("threads.send", params))
        .then(
          () => {
            messageIds.forget(of.threadId);
            setIsSending(false);
            return true;
          },
          (e) => {
            setIsSending(false);
            giveBack(drafts, of, message);
            onError(whyNotSent(e));
            return false;
          },
        );
    },
  };
}
