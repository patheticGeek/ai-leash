import type { GitWorktree } from "@ai-leash/core/types";

export function worktreeLabel(
  w: Pick<GitWorktree, "path" | "isPrimary">,
): string {
  if (w.isPrimary) return "primary";
  return w.path.split(/[\\/]/).filter(Boolean).pop() ?? w.path;
}
