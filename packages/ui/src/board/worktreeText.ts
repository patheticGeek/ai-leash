import { folderName } from "@ai-leash/core/text";
import type { PickedWorktrees, RemovableWorktree } from "@ai-leash/core/types";

// What's said of a worktree that wasn't made for its thread, there and on the
// phone.

export const worktreeWords = (count: number) => {
  const noun = count === 1 ? "worktree" : "worktrees";
  return {
    title: `Remove the ${noun} too?`,
    remove: `Remove ${noun}`,
    keep: `Keep ${noun}`,
  };
};

export function describeWorktrees(worktrees: readonly RemovableWorktree[]) {
  const names = worktrees.map(({ path }) => `“${folderName(path)}”`);
  if (worktrees.length > 1) {
    return `No other open thread works in the worktrees ${names.join(", ")}. Their branches stay either way.`;
  }
  const branch = worktrees[0]?.branch;
  return `No other open thread works in the worktree ${names[0]}. ${
    branch
      ? `Its branch ${branch} stays either way.`
      : "It has no branch checked out."
  }`;
}

// What can be set for it: the settings, there and on the phone.
export const PICKED_WORKTREE_OPTIONS = [
  { value: "ask", label: "Ask each time (default)" },
  { value: "remove", label: worktreeWords(1).remove },
  { value: "keep", label: worktreeWords(1).keep },
] satisfies { value: PickedWorktrees; label: string }[];
export const PICKED_WORKTREE_TITLE = "Worktrees you picked";
export const PICKED_WORKTREE_DESCRIPTION =
  "What happens to a worktree you picked for a thread, once that's done and no other open thread works there. One that was made for the thread is always removed. You're asked before work is lost, and branches stay.";

export const isPickedWorktrees = (value: string): value is PickedWorktrees =>
  PICKED_WORKTREE_OPTIONS.some((option) => option.value === value);
