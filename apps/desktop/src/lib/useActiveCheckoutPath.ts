import { useProjectRootOf } from "../data/projects";
import { getHomePath, useThreadRow } from "../data/threads";
import { useAppStore } from "../store";

// The checkout path (worktree or primary root) the currently focused
// thread is pinned to — or a new thread has picked — or null before
// any thread is known.
export function useActiveCheckoutPath(): string | null {
  const thread = useThreadRow(useAppStore((s) => s.activeThreadId));
  const draft = useAppStore((s) => s.draft);
  const threadRoot = useProjectRootOf(thread);
  if (thread) return thread.worktreePath ?? threadRoot ?? getHomePath();
  if (draft) return draft.worktreePath ?? draft.projectRoot ?? getHomePath();
  return null;
}
