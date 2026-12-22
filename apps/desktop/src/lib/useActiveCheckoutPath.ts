import { useThreadSummary } from "../data/threads";
import { useAppStore } from "../store";
import { threadCheckoutPath } from "../store/threadSlice";
import { getThreadsRoot } from "./threadsRoot";

// The checkout path (worktree or primary root) the currently focused
// thread is pinned to — or a new thread has picked — or null before
// any thread is known.
export function useActiveCheckoutPath(): string | null {
  const threadId = useAppStore((s) => s.activeThreadId);
  const draft = useAppStore((s) => s.draft);
  const remembered = useAppStore((s) =>
    threadId ? s.checkoutPathByThread[threadId] : undefined,
  );
  const projectRoot = useAppStore((s) => s.projectRoot);
  const thread = useThreadSummary(threadId);
  if (!threadId) {
    return draft
      ? (draft.worktreePath ?? draft.projectRoot ?? getThreadsRoot())
      : null;
  }
  if (remembered) return remembered;
  return thread ? threadCheckoutPath(thread) : projectRoot;
}
