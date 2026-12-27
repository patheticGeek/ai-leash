import type { NewWorktree } from "@ai-leash/core/types";
import { useDraft } from "../data/drafts";
import { useAppStore } from "../store";

/** Where the shown new thread is to work: a new worktree, which is made when it
 * starts, or else the one there is (null: the project's own folder). The former
 * is kept with the project's draft on the host, so a phone can pick it too. */
export function useDraftCheckout(): {
  newWorktree: NewWorktree | null;
  worktreePath: string | null;
} {
  const projectId = useAppStore((s) => s.projectId) ?? undefined;
  const worktreePath = useAppStore((s) => s.draft?.worktreePath ?? null);
  const draft = useDraft({ projectId });
  const newWorktree = (projectId && draft.newWorktree) || null;
  return { newWorktree, worktreePath: newWorktree ? null : worktreePath };
}
