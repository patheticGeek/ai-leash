import type { ProjectCheckouts } from "@ai-leash/core/host";
import { folderName } from "@ai-leash/core/text";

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
  changedFiles,
}: ProjectCheckouts): string {
  const changes =
    changedFiles === 0
      ? "no uncommitted changes"
      : `${changedFiles} uncommitted ${changedFiles === 1 ? "change" : "changes"}`;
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
