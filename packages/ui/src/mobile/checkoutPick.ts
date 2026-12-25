import type { HostWorktree, ProjectCheckouts } from "@ai-leash/core/host";
import { folderName } from "@ai-leash/core/text";
import { BRANCH_PAGES, type BranchPick } from "./branchPages";

/** Where a new thread works. */
export type CheckoutPick =
  | { kind: "main" }
  | { kind: "worktree"; path: string }
  /** One that's made for it. Without `base` its branch is there already. */
  | ({ kind: "new" } & BranchPick);

/** Where a new thread works, and the pages it leads to. */
export const CHECKOUT_SHEETS = [
  "checkout",
  "worktree",
  ...BRANCH_PAGES,
] as const;
export type CheckoutSheetName = (typeof CHECKOUT_SHEETS)[number];

/** A checkout's own name, and what's checked out there. */
export interface CheckoutName {
  name: string;
  branch: string | null;
}

export const worktreeName = ({
  path,
  branch,
  isPrimary,
}: HostWorktree): CheckoutName => ({
  name: isPrimary ? "Main checkout" : folderName(path),
  branch,
});

export function pickName(
  pick: CheckoutPick,
  { branch, worktrees }: ProjectCheckouts,
): CheckoutName {
  if (pick.kind === "main") return { name: "Main checkout", branch };
  if (pick.kind === "new") return { name: "New worktree", branch: pick.branch };
  const worktree = worktrees.find((w) => w.path === pick.path);
  return { name: folderName(pick.path), branch: worktree?.branch ?? null };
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
