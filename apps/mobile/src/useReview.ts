import { giveBack } from "@ai-leash/client/compose";
import { REVIEW_COMMENTS, useTopic } from "@ai-leash/client/topics";
import { HostCallError, NO_DRAFT } from "@ai-leash/core/host";
import type { ReviewComment } from "@ai-leash/core/types";
import type { CommentTarget } from "@ai-leash/core/workspace";
import { useRef, useState } from "react";
import { explain } from "./errors";
import type { ComputerHost } from "./link/computerHosts";
import { newId } from "./newId";

const NONE: ReviewComment[] = [];

const whyNotSent = (e: unknown) =>
  e instanceof HostCallError && e.code === "not_found"
    ? "Some of these comments were sent or deleted meanwhile. Look again before you send them."
    : explain(e);

// A comment's box says why one of these rejects.
const rejectWithWhy = (e: unknown) => Promise.reject(explain(e));

/** Leaves and changes comments. `known`: the thread they go to, if it's there:
 * a project's own is made for the first one. */
export function useAddComment(
  { host }: ComputerHost,
  known: string | null,
  projectId: string | null,
) {
  const [made, setMade] = useState<string | null>(null);
  const threadId = known ?? made;
  // One that may have arrived all the same is sent again as the same one.
  const lastTry = useRef<{ what: string; id: string } | null>(null);

  function commented() {
    if (threadId !== null || projectId === null) {
      return Promise.resolve(threadId);
    }
    return host
      .request("board.open_thread", { projectId })
      .then(({ thread }) => {
        setMade(thread.id);
        return thread.id;
      });
  }

  function add(path: string, target: CommentTarget, body: string) {
    const what = JSON.stringify([path, target, body]);
    if (lastTry.current?.what !== what) {
      lastTry.current = { what, id: newId() };
    }
    const { id: commentId } = lastTry.current;
    return commented()
      .then(async (to) => {
        if (to === null) return;
        const comment = { ...target, commentId, path, body };
        await host.request("review.add_comment", { ...comment, threadId: to });
        lastTry.current = null;
      })
      .catch(rejectWithWhy);
  }

  function edit(commentId: string, body: string) {
    if (threadId === null) return;
    return host
      .request("review.edit_comment", { threadId, commentId, body })
      .then(() => {})
      .catch(rejectWithWhy);
  }

  return { threadId, add, edit };
}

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
  // What's on its way. It stays shown until the computer answers, which it may
  // be told of as gone first.
  const [sent, setSent] = useState<typeof comments | null>(null);
  const isSending = sent !== null;
  return {
    comments: sent ?? comments,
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
      setSent(comments);
      // What's written from here on is for the next one.
      drafts.change(of, () => NO_DRAFT);
      return ready()
        .then(() => host.request("threads.send", params))
        .then(
          () => {
            messageIds.forget(of.threadId);
            setSent(null);
            return true;
          },
          (e) => {
            setSent(null);
            giveBack(drafts, of, message);
            onError(whyNotSent(e));
            return false;
          },
        );
    },
  };
}
