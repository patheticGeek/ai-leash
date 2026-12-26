import type { Checkout, CheckoutRef, Thread } from "@ai-leash/core/types";
import { skipToken, useQuery } from "@tanstack/react-query";
import { qk } from "./keys";
import { projectAt, projectRootOf } from "./projects";
import { getHomePath } from "./threads";

// A folder the window shows the files of: a project's own, one of its
// worktrees, or the home folder.
export interface ShownCheckout {
  // As the host takes it. Not by its thread, which the host may still be
  // starting.
  ref: CheckoutRef;
  path: string;
}

/** Where a thread runs: a worktree, or its project's main checkout when there
 * isn't one, or the home folder for one with no project. Null while its project
 * isn't known here. What's kept by checkout (Actions, say) goes by its path:
 * threads often share one. */
export function checkoutOfThread({
  projectId,
  worktreePath,
}: Pick<Thread, "projectId" | "worktreePath">): ShownCheckout | null {
  if (projectId === undefined) return { ref: {}, path: getHomePath() };
  const path = worktreePath ?? projectRootOf({ projectId });
  return path === null ? null : { ref: { projectId, worktreePath }, path };
}

/** Where a new thread would. */
export function checkoutOfDraft({
  projectRoot,
  worktreePath,
}: {
  projectRoot: string | null;
  worktreePath: string | null;
}): ShownCheckout | null {
  if (projectRoot === null) return checkoutOfThread({});
  const projectId = projectAt(projectRoot)?.id;
  if (projectId === undefined) return null;
  return checkoutOfThread({
    projectId,
    worktreePath: worktreePath ?? undefined,
  });
}

/** A checkout as the host last told of it (`followCheckout`); undefined until
 * it has. */
export function useCheckout(path: string): Checkout | undefined {
  return useQuery<Checkout>({
    queryKey: qk.checkout(path),
    queryFn: skipToken,
    gcTime: Number.POSITIVE_INFINITY,
  }).data;
}
