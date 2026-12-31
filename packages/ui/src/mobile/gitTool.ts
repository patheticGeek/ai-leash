import type { GitWorktree } from "@ai-leash/core/types";
import { GitBranch } from "lucide-react";
import { BRANCH_PAGES } from "./branchPages";
import type { PhoneRow } from "./PhoneRows";

/** What opens over its screen. */
export const GIT_SHEETS = ["new", "delete", "access", ...BRANCH_PAGES] as const;
export type GitSheet = (typeof GIT_SHEETS)[number];

/** The row of a Tools sheet for what's checked out. */
export interface GitTool {
  // Undefined until it's known, null when git doesn't know the folder.
  checkout: GitWorktree | null | undefined;
  // A project's worktrees are here too. A thread has them under its message
  // box.
  hasWorktrees: boolean;
  // Why there's nothing to open here.
  cannotOpen?: string;
  onOpen: () => void;
  // The same, from the line under a thread's message box. Left out where the
  // branch can't be changed.
  onSwitch?: () => void;
}

const branchOf = (checkout: GitTool["checkout"]) =>
  checkout === null ? "Not a git repository" : (checkout?.branch ?? undefined);

export const gitTitle = (hasWorktrees: boolean) =>
  hasWorktrees ? "Branches and worktrees" : "Branches";

export const gitToolRow = ({
  checkout,
  hasWorktrees,
  cannotOpen,
}: GitTool): PhoneRow => ({
  id: "git",
  label: gitTitle(hasWorktrees),
  description: cannotOpen,
  value: cannotOpen ? undefined : branchOf(checkout),
  icon: GitBranch,
  hasChevron: cannotOpen === undefined,
  isDisabled: cannotOpen !== undefined,
});
