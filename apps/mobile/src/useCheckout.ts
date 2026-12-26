import { CHECKOUT, useTopic } from "@ai-leash/client/topics";
import { supports } from "@ai-leash/core/remote";
import { mentionToken } from "@ai-leash/core/text";
import type { CheckoutRef } from "@ai-leash/core/types";
import { useToast } from "@ai-leash/ui/primitives";
import { useMemo } from "react";
import { whyNot } from "./access";
import { projectNameOfBoard } from "./boardAccess";
import { mentionInDraft } from "./drafts";
import { explain } from "./errors";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink } from "./link/hostLink";
import type { ComputerLists } from "./useLists";
import type { CheckoutOf } from "./useScreen";

/** The checkout, as the computer is asked about it: the same object for as long
 * as it's the same one. */
export function useCheckoutRef(of: CheckoutOf): CheckoutRef {
  const threadId = "threadId" in of ? of.threadId : undefined;
  const projectId = "projectId" in of ? of.projectId : undefined;
  return useMemo(
    () => (threadId === undefined ? { projectId } : { threadId }),
    [threadId, projectId],
  );
}

/** How often something in a checkout may have changed while it's followed,
 * which is while `isOn`. */
export function useCheckoutChanges(
  { topics }: ComputerHost,
  current: ComputerLink,
  of: CheckoutOf,
  isOn: boolean,
): number {
  const checkout = useCheckoutRef(of);
  const canFollow = isOn && supports(current, "checkout");
  const { value } = useTopic(topics, CHECKOUT, canFollow ? checkout : null);
  return value?.changes ?? 0;
}

/** Whose checkout it is, for its screens. */
export function useCheckoutOwner(lists: ComputerLists, of: CheckoutOf) {
  const own = "threadId" in of ? of.threadId : null;
  const projectId = "projectId" in of ? of.projectId : null;
  const thread = lists.all.threads.find((t) =>
    own === null ? t.isBoard && t.projectId === projectId : t.id === own,
  );
  return {
    /** The one its comments and messages go to, if it's there yet. */
    threadId: own ?? thread?.id ?? null,
    projectId,
    title:
      projectId !== null
        ? projectNameOfBoard(lists, projectId)
        : (thread?.title ?? ""),
    isRunning: thread?.state === "running",
  };
}

/** Puts a file or folder in the message that's written to the thread, and stays
 * where it is. Undefined where none can be written. */
export function useMentionFile(
  { host, drafts }: ComputerHost,
  current: ComputerLink,
  {
    threadId,
    projectId,
  }: { threadId: string | null; projectId: string | null },
): ((path: string) => void) | undefined {
  const showToast = useToast();
  const canWrite =
    current.methods !== null &&
    whyNot(current, "threads.send", "write") === null &&
    // A project's own thread is made for it.
    (threadId !== null ||
      whyNot(current, "board.open_thread", "write") === null);
  if (!canWrite) return undefined;
  return (path) => {
    const to =
      threadId === null && projectId !== null
        ? host
            .request("board.open_thread", { projectId })
            .then(({ thread }) => thread.id)
        : Promise.resolve(threadId);
    to.then(
      (id) => {
        if (!id) return;
        mentionInDraft(drafts, { threadId: id }, mentionToken(path));
        showToast({ body: "Added to your message." });
      },
      (e) => showToast({ type: "error", body: explain(e) }),
    );
  };
}
