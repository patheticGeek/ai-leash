import { randomBranchName } from "@ai-leash/core/new-thread";
import type {
  CheckoutRef,
  GitWorktree,
  NewWorktree,
} from "@ai-leash/core/types";
import type { FixedWorktree } from "@ai-leash/core/workspace";
import { CheckoutBar as CheckoutBarView } from "@ai-leash/ui/composer";
import { useCallback, useEffect, useState } from "react";
import { useCheckout } from "@/data/checkouts";
import { listBranches, listWorktrees } from "@/data/git";
import { useProject } from "@/data/projects";
import { host } from "@/lib/host";
import { useGitBranches } from "../hooks/useGitBranches";

export interface CheckoutBarProps {
  projectRoot: string;
  // The thread's worktree; null: it's in the primary checkout.
  worktreePath: string | null;
  // The one a new thread is to have, made when it starts; null: none.
  newWorktree: NewWorktree | null;
  // Null for one that hasn't started: what's picked is only for its start then.
  threadId: string | null;
  // Why the thread stays in its worktree. Null: it can move.
  fixed: FixedWorktree | null;
  // `null` means the primary checkout. Rejects with why it can't be, and so
  // does the next one.
  onWorktreeSelected: (worktreePath: string | null) => void | Promise<void>;
  onNewWorktree: (newWorktree: NewWorktree) => void | Promise<void>;
}

// The worktree and branch pickers under the message box: lists what git has
// and does what's picked. The branch is never read from storage, only
// watched live (see `git.rs`'s module doc), since it can drift from outside
// the app.
export default function CheckoutBar({
  projectRoot,
  worktreePath,
  newWorktree,
  threadId,
  fixed,
  onWorktreeSelected,
  onNewWorktree,
}: CheckoutBarProps) {
  const [worktrees, setWorktrees] = useState<GitWorktree[]>([]);
  const projectId = useProject(projectRoot)?.id;
  const cwd = worktreePath ?? projectRoot;
  const project: CheckoutRef = { projectId };
  const checkout: CheckoutRef = {
    projectId,
    worktreePath: worktreePath ?? undefined,
  };
  // The host tells of a switch, made here or outside the app.
  const branch = useCheckout(cwd)?.branch ?? null;
  // The repo's branches for a new worktree, and the checkout's to switch to.
  const repo = useGitBranches(project);
  const here = useGitBranches(checkout);

  const refreshWorktrees = useCallback(() => {
    if (projectId === undefined) return;
    listWorktrees(projectId)
      .then(setWorktrees)
      .catch(() => setWorktrees([]));
  }, [projectId]);

  useEffect(refreshWorktrees, [refreshWorktrees]);
  // A thread's new worktree wasn't there to list before it started.
  const isUnlisted =
    worktreePath !== null && !worktrees.some((w) => w.path === worktreePath);
  useEffect(() => {
    if (isUnlisted) refreshWorktrees();
  }, [isUnlisted, refreshWorktrees]);

  async function createWorktree(branch: string, base: string | null) {
    await onNewWorktree({ branch, base: base ?? undefined });
  }

  // Branches are listed fresh, since the picker's list only loads when it
  // opens.
  async function quickCreateWorktree() {
    const list = await listBranches(project);
    await createWorktree(
      randomBranchName(list.map((b) => b.name)),
      list.find((b) => b.isCurrent)?.name ?? list[0]?.name ?? null,
    );
  }

  async function deleteWorktree(path: string, isForced: boolean) {
    // Named by the thread, the host doesn't delete the one that it works in.
    const checkout = threadId ? { threadId } : project;
    const params = { checkout, path, isForced };
    await host.request("git.delete_worktree", params);
    setWorktrees((prev) => prev.filter((w) => w.path !== path));
  }

  async function createBranch(branch: string, base: string) {
    await host.request("git.switch", { checkout, branch, base });
    // This worktree's own label/branch in the left list may now be stale —
    // cheap enough to just refetch rather than patch it in place.
    refreshWorktrees();
  }

  async function deleteBranch(branch: string, isForced: boolean) {
    await host.request("git.delete_branch", { checkout, branch, isForced });
    here.removeBranch(branch);
  }

  return (
    <CheckoutBarView
      worktree={{
        worktrees,
        activePath: cwd,
        newWorktree,
        projectRoot,
        branches: repo.branches,
        fixed,
        isStarted: threadId !== null,
        onOpen: () => {
          refreshWorktrees();
          repo.refresh();
        },
        onSelect: (path, isPrimary) =>
          onWorktreeSelected(isPrimary ? null : path),
        onCreate: createWorktree,
        onDelete: deleteWorktree,
        onQuickCreate: quickCreateWorktree,
        suggestBranchName: () =>
          randomBranchName(repo.branches.map((b) => b.name)),
      }}
      branch={{
        branch,
        branches: here.branches,
        onOpen: here.refresh,
        onSelect: async (branch) => {
          await host.request("git.switch", { checkout, branch });
        },
        onCreate: createBranch,
        onDelete: deleteBranch,
      }}
    />
  );
}
