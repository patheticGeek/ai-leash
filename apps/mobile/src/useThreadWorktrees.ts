import { randomBranchName } from "@ai-leash/core/new-thread";
import type { Thread } from "@ai-leash/core/types";
import { fixedWorktree } from "@ai-leash/core/workspace";
import type { CheckoutPick, ThreadWorktrees } from "@ai-leash/ui/mobile";
import { useState } from "react";
import { whyNot } from "./access";
import { explain } from "./errors";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink } from "./link/hostLink";
import { useCheckouts } from "./useCheckouts";

/** Moving a started thread to another worktree, as the desktop's picker under
 * the message box does. Null where this phone can't. */
export function useThreadWorktrees({
  computer,
  current,
  thread,
  isRunning,
  isOpen,
}: {
  computer: ComputerHost;
  current: ComputerLink;
  // Left out: one without a checkout to pick.
  thread: Thread | undefined;
  isRunning: boolean;
  // The sheet with them is.
  isOpen: boolean;
}): ThreadWorktrees | null {
  const canMove =
    current.methods !== null &&
    !whyNot(current, "threads.switch_worktree", "") &&
    thread !== undefined &&
    !thread.isBoard;
  // Read anew each time they're looked at: they change on the computer too.
  const [opened, setOpened] = useState({ isOpen, count: 0 });
  if (opened.isOpen !== isOpen) {
    setOpened({ isOpen, count: opened.count + (isOpen ? 1 : 0) });
  }
  const checkouts = useCheckouts(
    computer,
    thread?.projectId ?? null,
    canMove && current.phase === "connected",
    opened.count,
  );
  if (!canMove) return null;
  const { id: threadId, worktreePath } = thread;
  const onChange = async (pick: CheckoutPick) => {
    const to =
      pick.kind === "new"
        ? { newWorktree: { branch: pick.branch, base: pick.base ?? undefined } }
        : { worktreePath: pick.kind === "worktree" ? pick.path : undefined };
    try {
      await computer.host.request("threads.switch_worktree", {
        threadId,
        ...to,
      });
    } catch (e) {
      throw new Error(explain(e));
    }
  };
  return {
    checkouts,
    value: worktreePath
      ? { kind: "worktree", path: worktreePath }
      : { kind: "main" },
    fixed: fixedWorktree(thread, isRunning),
    suggestBranch: () => randomBranchName(checkouts?.branches ?? []),
    onChange,
  };
}
