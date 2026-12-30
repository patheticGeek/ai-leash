import { folderName } from "@ai-leash/core/text";
import type { GitWorktree } from "@ai-leash/core/types";
import { BRANCH_PAGES, type BranchPick } from "./branchPages";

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

/** Where a thread works. */
export type CheckoutPick =
  | { kind: "main" }
  | { kind: "worktree"; path: string }
  /** One that's made for it: as it starts, or at once if it has. Without `base` its branch is there already. */
  | ({ kind: "new" } & BranchPick);

/** Where a thread works, and the pages that leads to. */
export const WORKTREE_SHEETS = [
  "checkout",
  "worktree",
  ...BRANCH_PAGES,
] as const;

/** The same with what's checked out there, for a new thread. A started one has
 * its branches on a screen of their own. */
export const CHECKOUT_SHEETS = [
  ...WORKTREE_SHEETS,
  "branches",
  "new-branch",
] as const;
export type CheckoutSheetName = (typeof CHECKOUT_SHEETS)[number];

/** A checkout's own name, and what's checked out there. */
export interface CheckoutName {
  name: string;
  /** Left out: none is checked out there. */
  branch?: string;
}

/** The project's own folder, as the desktop's pickers call it. */
export const PRIMARY = "primary";

export const worktreeName = ({
  path,
  branch,
  isPrimary,
}: GitWorktree): CheckoutName => ({
  name: isPrimary ? PRIMARY : folderName(path),
  branch,
});

export function pickName(
  pick: CheckoutPick,
  { branch, worktrees }: ProjectCheckouts,
): CheckoutName {
  if (pick.kind === "main") return { name: PRIMARY, branch };
  // Until it's made, the branch is what it's made from, or what it's to check
  // out.
  if (pick.kind === "new") {
    return { name: "New worktree", branch: pick.base ?? pick.branch };
  }
  const worktree = worktrees.find((w) => w.path === pick.path);
  return { name: folderName(pick.path), branch: worktree?.branch };
}

export function mainCheckoutDetail({
  branch,
  changedFileCount: count,
}: ProjectCheckouts): string {
  const changes =
    count === 0
      ? "no uncommitted changes"
      : `${count} uncommitted ${count === 1 ? "change" : "changes"}`;
  return `${branch ?? "detached"} · ${changes}`;
}

/** Where else than in `pick` a branch is checked out, by its name. */
export function branchesElsewhere(
  pick: CheckoutPick,
  { branch, worktrees }: ProjectCheckouts,
): Map<string, string> {
  const elsewhere = new Map<string, string>();
  if (pick.kind !== "main" && branch) elsewhere.set(branch, PRIMARY);
  for (const { path, branch: name } of worktrees) {
    const isIt = pick.kind === "worktree" && pick.path === path;
    if (name && !isIt) elsewhere.set(name, folderName(path));
  }
  return elsewhere;
}

/** For a new worktree: made off what the project's own folder is on. */
export const newBranchOf = (
  { branch, branches }: ProjectCheckouts,
  suggestBranch: () => string,
): BranchPick => ({
  branch: suggestBranch(),
  base: branch ?? branches[0] ?? "HEAD",
});

/** Git has a branch checked out in one place only. */
export const freeBranches = ({
  branch,
  worktrees,
  branches,
}: ProjectCheckouts): string[] =>
  branches.filter(
    (name) => name !== branch && !worktrees.some((w) => w.branch === name),
  );
