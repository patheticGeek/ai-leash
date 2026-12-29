import type { GitWorktree } from "@ai-leash/core/types";

/** Where something works, in a few words: the worktree's branch, or its folder
 * without one. */
export function worktreePlace({
  path,
  branch,
  isPrimary,
}: GitWorktree): string {
  if (isPrimary) return branch ? `Main checkout · ${branch}` : "Main checkout";
  return branch ?? path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}
