import { everyPage } from "@ai-leash/core/host";
import { supports } from "@ai-leash/core/remote";
import type { GitTool } from "@ai-leash/ui/mobile";
import { useCallback } from "react";
import { whyNot, whyTooOld } from "./access";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink } from "./link/hostLink";
import { useCheckoutChanges, useCheckoutRef } from "./useCheckout";
import { useRead } from "./useRead";
import { type CheckoutOf, openScreen, replaceScreen } from "./useScreen";

/** Why this computer has no branches for the phone. */
export const whyNoGit = (computer: ComputerLink) =>
  whyTooOld(computer, "git.worktrees", "see its branches") ?? undefined;

const canAskGit = (computer: ComputerLink) =>
  computer.methods !== null &&
  computer.phase === "connected" &&
  supports(computer, "git.worktrees");

/** A checkout's branches and its project's worktrees, read again with every
 * connection and whenever something in it may have changed. Undefined until
 * they're known; null when git doesn't know the folder. */
export function useGit(
  computer: ComputerHost,
  current: ComputerLink,
  of: CheckoutOf,
) {
  const { host } = computer;
  const canAsk = canAskGit(current);
  const version = useCheckoutChanges(computer, current, of, canAsk);
  const checkout = useCheckoutRef(of);
  const read = useCallback(async () => {
    const [{ worktrees, isNotARepository }, branches] = await Promise.all([
      host.request("git.worktrees", { checkout }),
      everyPage((cursor) => host.request("git.branches", { checkout, cursor })),
    ]);
    if (isNotARepository) return { branches: null, worktrees: null };
    return { branches: branches.flatMap((page) => page.branches), worktrees };
  }, [host, checkout]);
  const { value, error, reload, isReading } = useRead(
    JSON.stringify(checkout),
    canAsk ? read : null,
    version,
  );
  return {
    branches: value?.branches,
    worktrees: value?.worktrees,
    error,
    reload,
    isReloading: isReading,
  };
}

/** What's checked out, for a thread's or a board's Tools and the line under a
 * thread's message box: asked for while `isOn`, and again whenever something in
 * the checkout may have changed. */
export function useGitTool(
  computer: ComputerHost,
  current: ComputerLink,
  of: CheckoutOf,
  isOn: boolean,
): GitTool {
  const { host } = computer;
  const canAsk = isOn && canAskGit(current);
  const version = useCheckoutChanges(computer, current, of, canAsk);
  const checkout = useCheckoutRef(of);
  const read = useCallback(
    () => host.request("git.worktrees", { checkout }),
    [host, checkout],
  );
  const { value } = useRead(
    JSON.stringify(checkout),
    canAsk ? read : null,
    version,
  );
  return {
    checkout: value?.isNotARepository
      ? null
      : value?.worktrees.find((w) => w.isCurrent),
    hasWorktrees: "projectId" in of,
    cannotOpen: whyNoGit(current),
    // In the sheet's place: Back is to what's under it.
    onOpen: () => replaceScreen({ gitOf: of, sheet: null }),
    onSwitch: whyNot(current, "git.switch", "change its branches")
      ? undefined
      : () => openScreen({ gitOf: of, sheet: null }),
  };
}
