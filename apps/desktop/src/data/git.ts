import { everyPage } from "@ai-leash/core/host";
import type { CheckoutRef, GitBranch, GitWorktree } from "@ai-leash/core/types";
import { host } from "../lib/host";

/** The branches that can be checked out there: none outside a repository. */
export async function listBranches(
  checkout: CheckoutRef,
): Promise<GitBranch[]> {
  const pages = await everyPage((cursor) =>
    host.request("git.branches", { checkout, cursor }),
  );
  return pages.flatMap((page) => page.branches);
}

/** A project's checkouts, its main one first: none outside a repository. */
export async function listWorktrees(projectId: string): Promise<GitWorktree[]> {
  const checkout = { projectId };
  return (await host.request("git.worktrees", { checkout })).worktrees;
}
