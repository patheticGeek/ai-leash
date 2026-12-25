import { randomBranchName } from "@ai-leash/core/new-thread";
import type { GitWorktree } from "@ai-leash/core/types";
import { CheckoutBar as CheckoutBarView } from "@ai-leash/ui/composer";
import { useCallback, useEffect, useState } from "react";
import { host } from "@/lib/hostApi";
import { api } from "@/lib/tauriApi";
import { useCurrentGitBranch } from "@/lib/useCurrentGitBranch";
import { useGitBranches } from "../hooks/useGitBranches";

export interface CheckoutBarProps {
  projectRoot: string;
  // The thread's currently-active checkout — the primary root, or a
  // worktree path.
  cwd: string;
  // Only a thread that hasn't sent its first message yet can change
  // its worktree — once a real ACP/tool session is running against a cwd,
  // that cwd is fixed for the thread's lifetime. The branch picker has
  // no such restriction: what's checked out inside a given worktree can
  // change at any time without moving the thread to a different
  // directory. Mirrors `ThreadView.tsx`'s `isNewThread` — so a worktree is
  // only ever picked for a new thread, which has no id yet: picking
  // one just shows it (`set_view_root`), and the first message locks it in.
  editable: boolean;
  // `null` means the primary checkout.
  onWorktreeSelected: (worktreePath: string | null) => void;
}

// The worktree and branch pickers under the message box: lists what git has
// and does what's picked. The branch is never read from storage, only
// watched live (see `git.rs`'s module doc), since it can drift from outside
// the app.
export default function CheckoutBar({
  projectRoot,
  cwd,
  editable,
  onWorktreeSelected,
}: CheckoutBarProps) {
  const [worktrees, setWorktrees] = useState<GitWorktree[]>([]);
  // Live — updates on its own once `checkoutGitBranch` below actually moves
  // `HEAD`, via the same watcher this hook starts (see its doc comment), so
  // `selectBranch`/`createBranch` don't need to set it themselves.
  const branch = useCurrentGitBranch(cwd);
  // The repo's branches for a new worktree, and the checkout's to switch to.
  const main = {
    threadId: null,
    projectRoot,
    checkoutPath: projectRoot,
  };
  const here = { ...main, checkoutPath: cwd };
  const repo = useGitBranches(main);
  const checkout = useGitBranches(here);

  const refreshWorktrees = useCallback(() => {
    host.git
      .listWorktrees({ threadId: null, projectRoot, checkoutPath: null })
      .then((there) => setWorktrees(there ?? []))
      .catch(() => setWorktrees([]));
  }, [projectRoot]);

  useEffect(refreshWorktrees, [refreshWorktrees]);

  async function selectWorktree(path: string, isPrimary: boolean) {
    const worktreePath = isPrimary ? projectRoot : path;
    await api.setViewRoot(worktreePath);
    onWorktreeSelected(isPrimary ? null : worktreePath);
  }

  async function createWorktree(branchName: string, baseBranch: string | null) {
    const worktreePath = await host.git.createWorktree(
      main,
      branchName,
      baseBranch,
    );
    await api.setViewRoot(worktreePath);
    setWorktrees((prev) => [
      ...prev,
      { path: worktreePath, branch: branchName, isPrimary: false },
    ]);
    onWorktreeSelected(worktreePath);
  }

  // Branches are listed fresh, since the picker's list only loads when it
  // opens.
  async function quickCreateWorktree() {
    const list = (await host.git.listBranches(main)) ?? [];
    await createWorktree(
      randomBranchName(list.map((b) => b.name)),
      list.find((b) => b.isCurrent)?.name ?? list[0]?.name ?? null,
    );
  }

  async function deleteWorktree(path: string, force: boolean) {
    await host.git.deleteWorktree(main, path, force);
    setWorktrees((prev) => prev.filter((w) => w.path !== path));
  }

  async function createBranch(name: string, base: string) {
    await host.git.switchBranch(here, name, base);
    // This worktree's own label/branch in the left list may now be stale —
    // cheap enough to just refetch rather than patch it in place.
    refreshWorktrees();
  }

  async function deleteBranch(name: string, force: boolean) {
    await host.git.deleteBranch(here, name, force);
    checkout.removeBranch(name);
  }

  return (
    <CheckoutBarView
      worktree={{
        worktrees,
        activePath: cwd,
        projectRoot,
        branches: repo.branches,
        isEditable: editable,
        onOpen: () => {
          refreshWorktrees();
          repo.refresh();
        },
        onSelect: (path, isPrimary) => void selectWorktree(path, isPrimary),
        onCreate: createWorktree,
        onDelete: deleteWorktree,
        onQuickCreate: quickCreateWorktree,
        suggestBranchName: () =>
          randomBranchName(repo.branches.map((b) => b.name)),
      }}
      branch={{
        branch,
        branches: checkout.branches,
        onOpen: checkout.refresh,
        onSelect: (name) => host.git.switchBranch(here, name, null),
        onCreate: createBranch,
        onDelete: deleteBranch,
      }}
    />
  );
}
