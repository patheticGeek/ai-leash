import {
  checkoutOfDraft,
  checkoutOfThread,
  type ShownCheckout,
} from "../data/checkouts";
import { useProjects } from "../data/projects";
import { useThreadRow } from "../data/threads";
import { useAppStore } from "../store";
import { useDraftCheckout } from "./useDraftCheckout";

/** The checkout (worktree, or the project's own folder) the thread on screen
 * is pinned to, or a new thread has picked: null before any thread is known. */
export function useActiveCheckout(): ShownCheckout | null {
  const thread = useThreadRow(useAppStore((s) => s.activeThreadId));
  const draft = useAppStore((s) => s.draft);
  const { worktreePath } = useDraftCheckout();
  // Where a project is comes from there.
  useProjects();
  if (thread) return checkoutOfThread(thread);
  return draft && checkoutOfDraft({ ...draft, worktreePath });
}
