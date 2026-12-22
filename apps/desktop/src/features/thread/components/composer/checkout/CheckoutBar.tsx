import type { GitWorktree } from "@ai-leash/core/types";
import { HStack } from "@astryxdesign/core/HStack";
import { StackItem } from "@astryxdesign/core/Stack";
import * as stylex from "@stylexjs/stylex";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/tauriApi";
import { useCurrentGitBranch } from "@/lib/useCurrentGitBranch";
import BranchPicker from "./BranchPicker";
import WorktreePicker from "./WorktreePicker";
import { worktreeLabel } from "./worktreeLabel";

const styles = stylex.create({
  // Shrinks (to its trigger's truncated name) but never grows. The
  // popover's anchor wrapper around the trigger is sized to the whole
  // button and can't be styled; a one-column grid with a `minmax(0, 1fr)`
  // track stretches it to this box instead, so the name truncates.
  picker: {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr)",
    flexShrink: 1,
  },
});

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

// Sits directly below the composer: two ghost picker buttons, each opening
// a `Popover` above it (search, a compact list, inline create forms). No
// surface of its own — it holds controls (a `group`), not a message.
//
// Two independent pickers share the bar: which worktree (left) and which
// branch is checked out there (right, pinned to the far edge). They're
// separate because a worktree's checked-out branch can be changed on its
// own (`git checkout` inside it) without moving the thread to a
// different directory — and because what's checked out can also drift from
// outside the app entirely, which is why the branch side is never read from
// storage, only watched live (see `git.rs`'s module doc).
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

  const refreshWorktrees = useCallback(() => {
    api
      .listGitWorktrees(projectRoot)
      .then(setWorktrees)
      .catch(() => setWorktrees([]));
  }, [projectRoot]);

  useEffect(refreshWorktrees, [refreshWorktrees]);

  async function selectWorktree(path: string, isPrimary: boolean) {
    const worktreePath = isPrimary ? projectRoot : path;
    await api.setViewRoot(worktreePath);
    onWorktreeSelected(isPrimary ? null : worktreePath);
  }

  async function createWorktree(branchName: string, baseBranch: string | null) {
    const worktreePath = await api.createGitWorktree(
      projectRoot,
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

  async function deleteWorktree(path: string, force: boolean) {
    await api.deleteGitWorktree(projectRoot, path, force);
    setWorktrees((prev) => prev.filter((w) => w.path !== path));
  }

  async function selectBranch(name: string) {
    await api.checkoutGitBranch(cwd, name, null);
  }

  async function createBranch(name: string, base: string) {
    await api.checkoutGitBranch(cwd, name, base);
    // This worktree's own label/branch in the left list may now be stale —
    // cheap enough to just refetch rather than patch it in place.
    refreshWorktrees();
  }

  const active = worktrees.find(
    (w) => (w.isPrimary ? projectRoot : w.path) === cwd,
  );

  return (
    <HStack
      role="group"
      aria-label="Checkout"
      align="center"
      justify="between"
      gap={3}
      paddingInline={1}
    >
      {/* Each picker's popover wraps its trigger in an element that can't
          shrink, so in a narrow pane the names never truncated and the
          branch ran past the edge. These let them give way. */}
      <StackItem xstyle={styles.picker}>
        <WorktreePicker
          worktrees={worktrees}
          activePath={cwd}
          projectRoot={projectRoot}
          label={active ? worktreeLabel(active) : "primary"}
          editable={editable}
          onRefresh={refreshWorktrees}
          onSelect={selectWorktree}
          onCreate={createWorktree}
          onDelete={deleteWorktree}
        />
      </StackItem>
      <StackItem xstyle={styles.picker}>
        <BranchPicker
          cwd={cwd}
          branch={branch}
          onSelect={selectBranch}
          onCreate={createBranch}
          onDelete={(name, force) => api.deleteGitBranch(cwd, name, force)}
        />
      </StackItem>
    </HStack>
  );
}
