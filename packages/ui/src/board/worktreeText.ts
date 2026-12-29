import type { PickedWorktrees } from "@ai-leash/core/types";

// What's said of a worktree that wasn't made for its thread, there and on the
// phone.

export const WORKTREE_TITLE = "Remove the worktree too?";
export const REMOVE_WORKTREE = "Remove worktree";
export const KEEP_WORKTREE = "Keep worktree";

// What can be set for it: the settings, there and on the phone.
export const PICKED_WORKTREE_OPTIONS = [
  { value: "ask", label: "Ask each time (default)" },
  { value: "remove", label: REMOVE_WORKTREE },
  { value: "keep", label: KEEP_WORKTREE },
] satisfies { value: PickedWorktrees; label: string }[];
export const PICKED_WORKTREE_TITLE = "Worktrees you picked";
export const PICKED_WORKTREE_DESCRIPTION =
  "What happens to a worktree you picked for a thread, once you mark that as done and no other open thread works there. One that was made for the thread is always removed. You're asked before work is lost, and branches stay.";

export const isPickedWorktrees = (value: string): value is PickedWorktrees =>
  PICKED_WORKTREE_OPTIONS.some((option) => option.value === value);
