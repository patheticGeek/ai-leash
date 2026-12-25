import type { HostCheckout } from "@ai-leash/core/host";
import type { RemoteThread } from "@ai-leash/core/remote";
import { mentionToken } from "@ai-leash/core/text";
import { useToast } from "@ai-leash/ui/primitives";
import { useMemo } from "react";
import { whyNot } from "./access";
import { projectNameOf } from "./boardAccess";
import { mentionInDraft } from "./drafts";
import { messageOf } from "./errors";
import type { ThreadHost } from "./host/threadHosts";
import type { ComputerLink } from "./link/hostLink";
import type { CheckoutOf } from "./useScreen";
import { useThreadRow } from "./useThreadRow";

/** The checkout, as a host is asked about it. */
export function useCheckout(of: CheckoutOf): HostCheckout {
  const threadId = "threadId" in of ? of.threadId : null;
  const projectRoot = "projectId" in of ? of.projectId : null;
  return useMemo(
    () => ({ threadId, projectRoot, checkoutPath: null }),
    [threadId, projectRoot],
  );
}

/** Whose checkout it is, for its screens. */
export function useCheckoutOwner(
  host: ThreadHost,
  current: ComputerLink,
  of: CheckoutOf,
) {
  const own = "threadId" in of ? of.threadId : null;
  const projectId = "projectId" in of ? of.projectId : null;
  const ownRow = useThreadRow(host, current, own);
  const projectThread = current.threads.find(
    (t) => projectId !== null && t.isBoard && t.projectId === projectId,
  );
  const thread: RemoteThread | undefined = ownRow ?? projectThread;
  return {
    /** The one its comments and messages go to, if it's there yet. */
    threadId: own ?? projectThread?.id ?? null,
    projectId,
    title:
      projectId !== null
        ? projectNameOf(current, projectId)
        : (thread?.title ?? thread?.projectName ?? ""),
    isRunning: thread?.state === "running",
    /** Its agent may have changed something once a turn is over: what there is
     * to say of the files is asked again with another one. */
    version: thread?.state === "running" ? "running" : "",
  };
}

/** Puts a file or folder in the message that's written to the thread, and stays
 * where it is. Undefined where none can be written. */
export function useMentionFile(
  { api, drafts }: ThreadHost,
  current: ComputerLink,
  {
    threadId,
    projectId,
  }: { threadId: string | null; projectId: string | null },
): ((path: string) => void) | undefined {
  const showToast = useToast();
  const canWrite =
    current.features !== null &&
    whyNot(current, "compose", "write") === null &&
    // A project's own thread is made for it.
    (threadId !== null || whyNot(current, "board", "write") === null);
  if (!canWrite) return undefined;
  return (path) => {
    const to =
      threadId === null && projectId !== null
        ? api.board.openProjectThread(projectId)
        : Promise.resolve(threadId);
    to.then(
      (id) => {
        if (!id) return;
        mentionInDraft({ drafts, of: { threadId: id } }, mentionToken(path));
        showToast({ body: "Added to your message." });
      },
      (e) => showToast({ type: "error", body: messageOf(e) }),
    );
  };
}
