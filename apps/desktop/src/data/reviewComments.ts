import { createReviewDrafts, useReviewComments } from "@ai-leash/client/review";
import type { ReviewComment } from "@ai-leash/core/workspace";
import { useToast } from "@ai-leash/ui/primitives";
import { host } from "../lib/hostApi";
import { LS_KEYS } from "../lib/localStorageKeys";
import { api } from "../lib/tauriApi";
import { localStorageJson } from "../store/localStorageJson";

const drafts = createReviewDrafts(host.review);

/** A thread's review comments that aren't sent yet, left here or on a phone:
 * the backend keeps them (`review.rs`). A new thread has none until its first
 * message. */
export function useThreadReview(threadId: string | null) {
  const { comments } = useReviewComments(drafts, threadId);
  const showToast = useToast();
  return {
    comments,
    add: async (comment: ReviewComment) => {
      if (threadId) await drafts.add(threadId, comment);
    },
    edit: async (id: string, body: string) => {
      if (threadId) await drafts.edit(threadId, id, body);
    },
    remove: (...ids: string[]) => {
      if (!threadId) return;
      drafts.remove(threadId, ids).catch((e) => {
        const body = `Couldn't delete the comment: ${e}`;
        showToast({ type: "error", body });
      });
    },
  };
}

/** Comments from when this window kept them itself: over to the backend, once.
 * What can't go now is tried again at the next start. */
export async function importReviewComments(): Promise<void> {
  const kept = localStorageJson.read<Record<string, ReviewComment[]>>(
    LS_KEYS.reviewComments,
    {},
  );
  const left: Record<string, ReviewComment[]> = {};
  for (const [threadId, comments] of Object.entries(kept)) {
    try {
      if (!(await api.getThread(threadId))) continue;
      for (const comment of comments) {
        await api.addReviewComment(threadId, comment);
      }
    } catch (e) {
      console.error("Couldn't move review comments to the backend", e);
      left[threadId] = comments;
    }
  }
  if (Object.keys(left).length > 0) {
    localStorageJson.write(LS_KEYS.reviewComments, left);
  } else {
    localStorage.removeItem(LS_KEYS.reviewComments);
  }
}
