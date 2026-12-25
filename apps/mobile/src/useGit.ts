import type { GitTool } from "@ai-leash/ui/mobile";
import { useCallback, useState } from "react";
import { whyNot, whyTooOld } from "./access";
import type { ThreadHost } from "./host/threadHosts";
import type { ComputerLink } from "./link/hostLink";
import { useAnswer } from "./useAnswer";
import { useCheckout } from "./useCheckout";
import { type CheckoutOf, openScreen, replaceScreen } from "./useScreen";

/** Why this computer has no branches for the phone. */
export const whyNoGit = (computer: ComputerLink) =>
  whyTooOld(computer, "git", "see its branches") ?? undefined;

const canAskGit = (computer: ComputerLink) =>
  computer.features !== null &&
  computer.phase === "connected" &&
  !whyNoGit(computer);

/** A checkout's branches and its project's worktrees, asked again with every
 * connection and whenever `version` is another. Undefined until they're known;
 * null when git doesn't know the folder. */
export function useGit(
  { api }: ThreadHost,
  computer: ComputerLink,
  of: CheckoutOf,
  version: string,
) {
  const { git } = api;
  const checkout = useCheckout(of);
  const [asked, setAsked] = useState(0);
  const ask = useCallback(() => {
    setAsked((n) => n + 1);
    const answer = Promise.all([
      git.listBranches(checkout),
      git.listWorktrees(checkout),
    ]);
    const isThere = () => setAsked((n) => n - 1);
    answer.then(isThere, isThere);
    return answer;
  }, [git, checkout]);
  const { answer, error, reload } = useAnswer(
    JSON.stringify(checkout),
    canAskGit(computer) ? ask : null,
    version,
  );
  return {
    branches: answer?.[0],
    worktrees: answer?.[1],
    error,
    reload,
    isReloading: asked > 0,
  };
}

/** What's checked out, for a thread's or a board's Tools and the line under a
 * thread's message box: asked for while `isOn`, and again with another
 * `version`. */
export function useGitTool(
  { api }: ThreadHost,
  computer: ComputerLink,
  of: CheckoutOf,
  isOn: boolean,
  version = "",
): GitTool {
  const { git } = api;
  const checkout = useCheckout(of);
  const ask = useCallback(
    () => git.listWorktrees(checkout).then((worktrees) => ({ worktrees })),
    [git, checkout],
  );
  const { answer } = useAnswer(
    JSON.stringify(checkout),
    isOn && canAskGit(computer) ? ask : null,
    version,
  );
  return {
    checkout:
      answer?.worktrees === null
        ? null
        : answer?.worktrees.find((w) => w.isCurrent),
    hasWorktrees: "projectId" in of,
    cannotOpen: whyNoGit(computer),
    // In the sheet's place: Back is to what's under it.
    onOpen: () => replaceScreen({ gitOf: of, sheet: null }),
    onSwitch: whyNot(computer, "git", "change its branches")
      ? undefined
      : () => openScreen({ gitOf: of, sheet: null }),
  };
}
