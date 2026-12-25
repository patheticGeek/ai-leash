import { randomBranchName } from "@ai-leash/core/new-thread";
import { GitScreen, type GitSheet } from "@ai-leash/ui/mobile";
import { useCallback } from "react";
import { whyNot } from "./access";
import { connectAgain, connectionOf } from "./connection";
import { codeOf, messageOf } from "./errors";
import type { ThreadHost } from "./host/threadHosts";
import type { ComputerLink, HostLink } from "./link/hostLink";
import { changeNewThread, prepareNewThread } from "./newThreadSettings";
import { useCheckout, useCheckoutOwner } from "./useCheckout";
import { useGit, whyNoGit } from "./useGit";
import { type GitScreenRef, goBack, openScreen, useSheet } from "./useScreen";

/** What git itself refuses, which can be forced, in its words. */
const refusalOf = (e: unknown) => {
  if (codeOf(e) === "failed") return messageOf(e);
  throw e;
};

/** A checkout's branches, and a project's worktrees, on the computer the app is
 * on. Key it by whose that is. */
export function Git({
  link,
  host,
  current,
  screen: { gitOf, sheet, isPicking },
}: {
  link: HostLink;
  host: ThreadHost;
  current: ComputerLink;
  screen: GitScreenRef;
}) {
  const { git } = host.api;
  const checkout = useCheckout(gitOf);
  const owner = useCheckoutOwner(host, current, gitOf);
  const { reload, ...there } = useGit(host, current, gitOf, owner.version);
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
    current.features !== null &&
    projectId !== null &&
    whyNot(current, "new_thread", "start threads") === null;

  /** Whatever came of it, what there is now is what the computer says. */
  const change = <T,>(done: Promise<T>) => done.finally(reload);
  const remove = (done: Promise<void>) =>
    change(done.then(() => null, refusalOf));
  return (
    <GitScreen
      connection={connectionOf(current)}
      subtitle={owner.title}
      cannotOpen={whyNoGit(current)}
      cannotChange={whyNot(current, "git", "change its branches") ?? undefined}
      {...there}
      hasWorktrees={projectId !== null}
      onReload={reload}
      onSwitch={(branch, base) =>
        change(git.switchBranch(checkout, branch, base))
      }
      onCreateWorktree={async (branch, base) => {
        await change(git.createWorktree(checkout, branch, base));
      }}
      onDeleteBranch={(name, isForced) =>
        remove(git.deleteBranch(checkout, name, isForced))
      }
      onDeleteWorktree={(path, isForced) =>
        remove(git.deleteWorktree(checkout, path, isForced))
      }
      onUseWorktree={
        canStart
          ? ({ path, isPrimary }) => {
              if (!isPicking)
                prepareNewThread(host.drafts, current.id, projectId);
              changeNewThread(current.id, {
                checkout: isPrimary
                  ? { kind: "main" }
                  : { kind: "worktree", path },
              });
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
