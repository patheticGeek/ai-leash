import type { GitBranch } from "@ai-leash/core/types";

/** What a new branch is made off: the one picked, else the checked-out one,
 * else the first. */
export function baseBranchOf(
  branches: readonly GitBranch[],
  picked: string | null,
): string | null {
  return (
    picked ??
    branches.find((b) => b.isCurrent)?.name ??
    branches[0]?.name ??
    null
  );
}
