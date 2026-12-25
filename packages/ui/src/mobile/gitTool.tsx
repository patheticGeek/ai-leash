import type { HostWorktree } from "@ai-leash/core/host";
import { Icon } from "@astryxdesign/core/Icon";
import { GitBranch } from "lucide-react";
import type { PanelRow } from "../panels/PanelRows";

/** What opens over its screen. */
export const GIT_SHEETS = ["new", "delete"] as const;
export type GitSheet = (typeof GIT_SHEETS)[number];

/** The row of a Tools sheet for what's checked out. */
export interface GitTool {
  // Undefined until it's known, null when git doesn't know the folder.
  checkout: HostWorktree | null | undefined;
  // A project's worktrees are here too. A thread stays in its own.
  hasWorktrees: boolean;
  // Why there's nothing to open here.
  cannotOpen?: string;
  onOpen: () => void;
}

function summaryOf(checkout: GitTool["checkout"]): string {
  if (checkout === undefined) return "What's checked out";
  if (checkout === null) return "Not a git repository";
  const { isPrimary, branch } = checkout;
  const where = isPrimary ? "Main checkout" : "Worktree";
  return `${where} · ${branch ?? "no branch"}`;
}

export const gitTitle = (hasWorktrees: boolean) =>
  hasWorktrees ? "Branches and worktrees" : "Branches";

export const gitToolRow = ({
  checkout,
  hasWorktrees,
  cannotOpen,
}: GitTool): PanelRow => ({
  id: "git",
  label: gitTitle(hasWorktrees),
  description: cannotOpen ?? summaryOf(checkout),
  startContent: <Icon icon={GitBranch} color="secondary" />,
  isDisabled: cannotOpen !== undefined,
});
