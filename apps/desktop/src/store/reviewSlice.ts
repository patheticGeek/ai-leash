import type { StateCreator } from "zustand";
import type { ReviewComment } from "../features/review/reviewComments";
import { LS_KEYS } from "../lib/localStorageKeys";
import type { AppStore } from "./index";
import { localStorageJson } from "./localStorageJson";

// Draft review comments (see `features/review/reviewComments.ts`), per
// thread id, kept in localStorage so they survive a reload until
// "Send review" posts them (or the thread is deleted).
type ReviewCommentsByThread = Record<string, ReviewComment[]>;

function load(): ReviewCommentsByThread {
  const parsed = localStorageJson.read<unknown>(LS_KEYS.reviewComments, {});
  return parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? (parsed as ReviewCommentsByThread)
    : {};
}

export interface ReviewSlice {
  reviewComments: ReviewCommentsByThread;
  addReviewComment: (threadId: string, comment: ReviewComment) => void;
  editReviewComment: (threadId: string, id: string, body: string) => void;
  deleteReviewComment: (threadId: string, id: string) => void;
  // After "Send review", and when the thread is deleted.
  clearReviewComments: (threadId: string) => void;
}

export const reviewSlice: StateCreator<AppStore, [], [], ReviewSlice> = (
  set,
  get,
) => {
  function update(
    threadId: string,
    change: (comments: ReviewComment[]) => ReviewComment[],
  ) {
    const reviewComments = { ...get().reviewComments };
    const next = change(reviewComments[threadId] ?? []);
    if (next.length > 0) reviewComments[threadId] = next;
    else delete reviewComments[threadId];
    localStorageJson.write(LS_KEYS.reviewComments, reviewComments);
    set({ reviewComments });
  }

  return {
    reviewComments: load(),
    addReviewComment: (threadId, comment) =>
      update(threadId, (comments) => [...comments, comment]),
    editReviewComment: (threadId, id, body) =>
      update(threadId, (comments) =>
        comments.map((c) => (c.id === id ? { ...c, body } : c)),
      ),
    deleteReviewComment: (threadId, id) =>
      update(threadId, (comments) => comments.filter((c) => c.id !== id)),
    clearReviewComments: (threadId) => update(threadId, () => []),
  };
};

const NONE: ReviewComment[] = [];

// A thread's draft comments — a stable empty array when it has none,
// so selectors don't re-render on every store change.
export function reviewCommentsFor(
  s: Pick<ReviewSlice, "reviewComments">,
  threadId: string | null,
): ReviewComment[] {
  return (threadId && s.reviewComments[threadId]) || NONE;
}
