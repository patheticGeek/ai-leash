import type { HostWorktree, ProjectCheckouts } from "@ai-leash/core/host";
import { folderName } from "@ai-leash/core/text";
import { BRANCH_PAGES, type BranchPick } from "./branchPages";

/** Where a new thread works. */
export type CheckoutPick =
  | { kind: "main" }
  | { kind: "worktree"; path: string }
  /** One that's made for it. Without `base` its branch is there already. */
  | ({ kind: "new" } & BranchPick);

/** Where a new thread works, what's checked out there, and the pages those lead
 * to. */
export const CHECKOUT_SHEETS = [
  "checkout",
  "worktree",
  "branches",
  "new-branch",
  ...BRANCH_PAGES,
] as const;
export type CheckoutSheetName = (typeof CHECKOUT_SHEETS)[number];

/** A checkout's own name, and what's checked out there. */
export interface CheckoutName {
  name: string;
  branch: string | null;
}

/** The project's own folder, as the desktop's pickers call it. */
export const PRIMARY = "primary";

export const worktreeName = ({
  path,
  branch,
  isPrimary,
}: HostWorktree): CheckoutName => ({
  name: isPrimary ? PRIMARY : folderName(path),
  branch,
});

export function pickName(
  pick: CheckoutPick,
  { branch, worktrees }: ProjectCheckouts,
): CheckoutName {
  if (pick.kind === "main") return { name: PRIMARY, branch };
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
