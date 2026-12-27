import { folderName } from "@ai-leash/core/text";
import type { GitWorktree } from "@ai-leash/core/types";

/** What a project's git has. */
export interface ProjectCheckouts {
  /** The main checkout's. Left out: none is checked out there. */
  branch?: string;
  /** The main checkout's too: those that aren't committed. */
  changedFileCount: number;
  /** All but the main one. */
  worktrees: readonly GitWorktree[];
  branches: readonly string[];
}

/** Where a new thread works. */
export type CheckoutPick =
  | { kind: "main" }
  | { kind: "worktree"; path: string }
  /** One that's made for it. Without `base` its branch is there already. */
  | { kind: "new"; branch: string; base: string | null };

/** On the button that opens the sheet: the checkout, then its branch. */
export function checkoutLabel(
  pick: CheckoutPick,
  { branch, worktrees }: ProjectCheckouts,
): string {
  if (pick.kind === "main") {
    return ["Main checkout", branch].filter(Boolean).join(" · ");
  }
  if (pick.kind === "new") {
    return ["New worktree", pick.branch].filter(Boolean).join(" · ");
  }
  const worktree = worktrees.find((w) => w.path === pick.path);
  const names = [folderName(pick.path), worktree?.branch];
  return names.filter(Boolean).join(" · ");
}

export function mainCheckoutDetail({
  branch,
  changedFileCount: count,
}: ProjectCheckouts): string {
  const changes =
    count === 0
      ? "no uncommitted changes"
      : `${count} uncommitted ${count === 1 ? "change" : "changes"}`;
  return `${branch ?? "No branch"} · ${changes}`;
}

/** Git has a branch checked out in one place only. */
export const freeBranches = ({
  branch,
  worktrees,
  branches,
}: ProjectCheckouts): string[] =>
  branches.filter(
    (name) => name !== branch && !worktrees.some((w) => w.branch === name),
  );
