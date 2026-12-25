import { useCallback, useSyncExternalStore } from "react";
import {
  NO_DRAFTS,
  type ReviewDrafts,
  type ReviewDraftsState,
} from "./reviewDrafts";

const noop = () => () => {};

/** A thread's review comments that aren't sent yet, as they change here or
 * elsewhere. `threadId`: null for a new thread, which has none. */
export function useReviewComments(
  drafts: ReviewDrafts,
  threadId: string | null,
): ReviewDraftsState {
  const subscribe = useCallback(
    (listener: () => void) =>
      threadId === null ? noop() : drafts.subscribe(threadId, listener),
    [drafts, threadId],
  );
  return useSyncExternalStore(subscribe, () =>
    threadId === null ? NO_DRAFTS : drafts.getState(threadId),
  );
}
