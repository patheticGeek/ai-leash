import { everyPage } from "@ai-leash/core/host";
import type { ProjectCheckouts } from "@ai-leash/ui/mobile";
import { useCallback } from "react";
import type { ComputerHost } from "./link/computerHosts";
import { useAnswer } from "./useAnswer";

/** Where a new thread of the project can work. Null while that isn't known, and
 * for a project without git, where there's nothing to pick. */
export function useCheckouts(
  { host }: ComputerHost,
  projectId: string | null,
  canAsk: boolean,
  /** Another one, and it's all asked for again. */
  version = 0,
): ProjectCheckouts | null {
  const ask = useCallback(async (): Promise<ProjectCheckouts | null> => {
    // `version` is read so that the compiler keeps it: another one asks again.
    if (projectId === null || version < 0) return null;
    const checkout = { projectId };
    const { worktrees, isNotARepository } = await host.request(
      "git.worktrees",
      { checkout },
    );
    if (isNotARepository) return null;
    const [branches, changes] = await Promise.all([
      everyPage((cursor) => host.request("git.branches", { checkout, cursor })),
      everyPage((cursor) =>
        host.request("files.changes", { checkout, cursor }),
      ),
    ]);
    const files = changes.flatMap((page) => page.files);
    return {
      branch: worktrees.find((w) => w.isPrimary)?.branch,
      changedFileCount: files.filter((f) => f.change !== undefined).length,
      worktrees: worktrees.filter((w) => !w.isPrimary),
      branches: branches.flatMap((page) => page.branches.map((b) => b.name)),
    };
  }, [host, projectId, version]);
  return useAnswer(projectId ?? "", canAsk ? ask : null);
}
