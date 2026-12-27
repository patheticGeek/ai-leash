import { HostCallError } from "@ai-leash/core/host";
import { randomBranchName } from "@ai-leash/core/new-thread";
import { GitScreen, type GitSheet } from "@ai-leash/ui/mobile";
import { useCallback } from "react";
import { whyNot } from "./access";
import { connectAgain, connectionOf } from "./connection";
import { explain } from "./errors";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink, HostLink } from "./link/hostLink";
import { pickCheckout, prepareNewThread } from "./newThreadSettings";
import { useCheckoutOwner, useCheckoutRef } from "./useCheckout";
import { useGit, whyNoGit } from "./useGit";
import type { ComputerLists } from "./useLists";
import { type GitScreenRef, goBack, openScreen, useSheet } from "./useScreen";

const rejectWith = (e: unknown): never => {
  throw new Error(explain(e));
};

/** What git itself refuses, which can be forced, in its words. */
const refusalOf = (e: unknown) =>
  e instanceof HostCallError && e.code === "failed" ? e.message : rejectWith(e);

/** A checkout's branches, and a project's worktrees, on the computer the app is
 * on. Key it by whose that is. */
export function Git({
  link,
  computer,
  lists,
  current,
  screen: { gitOf, sheet, isPicking },
}: {
  link: HostLink;
  computer: ComputerHost;
  lists: ComputerLists;
  current: ComputerLink;
  screen: GitScreenRef;
}) {
  const { host } = computer;
  const checkout = useCheckoutRef(gitOf);
  const owner = useCheckoutOwner(lists, gitOf);
  const { reload, ...there } = useGit(computer, current, gitOf);
  const openSheet = useCallback(
    (next: GitSheet) =>
      openScreen({
        gitOf,
        sheet: next,
        ...(isPicking ? { isPicking } : {}),
      }),
    [gitOf, isPicking],
  );
  const onSheetChange = useSheet(sheet, openSheet);
  const { projectId } = owner;
  const canStart =
    current.methods !== null &&
    projectId !== null &&
    whyNot(current, "threads.start", "start threads") === null;

  /** Whatever came of it, what there is now is what the computer says. */
  const change = (done: Promise<unknown>) =>
    done.finally(reload).then(() => {}, rejectWith);
  const remove = (done: Promise<unknown>) =>
    done.finally(reload).then(() => null, refusalOf);
  return (
    <GitScreen
      connection={connectionOf(current)}
      subtitle={owner.title}
      cannotOpen={whyNoGit(current)}
      cannotChange={
        whyNot(current, "git.switch", "change its branches") ?? undefined
      }
      {...there}
      hasWorktrees={projectId !== null}
      onReload={reload}
      onSwitch={(branch, base) =>
        change(
          host.request("git.switch", {
            checkout,
            branch,
            base: base ?? undefined,
          }),
        )
      }
      onCreateWorktree={(branch, base) =>
        change(
          host.request("git.create_worktree", {
            checkout,
            branch,
            base: base ?? undefined,
          }),
        )
      }
      onDeleteBranch={(branch, isForced) =>
        remove(
          host.request("git.delete_branch", { checkout, branch, isForced }),
        )
      }
      onDeleteWorktree={(path, isForced) =>
        remove(
          host.request("git.delete_worktree", { checkout, path, isForced }),
        )
      }
      onUseWorktree={
        canStart
          ? ({ path, isPrimary }) => {
              if (!isPicking)
                prepareNewThread(current.id, computer.drafts, projectId);
              pickCheckout(
                current.id,
                computer.drafts,
                projectId,
                isPrimary ? { kind: "main" } : { kind: "worktree", path },
              );
              // Back to the one it was opened from.
              if (isPicking) goBack();
              else openScreen({ newThread: { sheet: null } });
            }
          : undefined
      }
      suggestBranch={() =>
        randomBranchName((there.branches ?? []).map((b) => b.name))
      }
      sheet={sheet}
      onSheetChange={onSheetChange}
      onBack={goBack}
      onRetry={link.retryNow}
      onConnect={() => connectAgain(link, current)}
    />
  );
}
