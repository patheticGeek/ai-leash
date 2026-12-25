import type { LosesWork } from "@ai-leash/core/host";
import { insertQuote, threadTitle } from "@ai-leash/core/text";
import {
  type OpenThread,
  type ThreadActionsProps,
  useThreadDoneToast,
} from "@ai-leash/ui/mobile";
import { useToast } from "@ai-leash/ui/primitives";
import { useEffect, useRef, useState } from "react";
import { whyNot } from "./access";
import { changeDraft } from "./drafts";
import { codeOf, messageOf } from "./errors";
import type { ThreadHost } from "./host/threadHosts";
import type { ComputerLink } from "./link/hostLink";
import { newId } from "./newId";
import {
  closeThreadActions,
  isStillAt,
  openFromThreadActions,
  openScreen,
  showThreadAction,
  whereIsIt,
} from "./useScreen";

/** The side thread last opened here of a thread. The computer lists one only
 * once something is written in it. */
const lastSideThread = new Map<string, string>();

const idOf = (open: OpenThread) => {
  switch (open.kind) {
    case "thread":
      return open.thread.id;
    case "sub-agent":
      return open.subAgent.id;
    case "side-thread":
      return open.sideThread.id;
  }
};

/** What the user can do to a thread itself, from its row or its own screen
 * alike: which of it this phone may, and doing it. The sheet that's open is in
 * the page's address (`useScreen`), which each of these moves on from. */
export function useThreadActions({
  host,
  current,
  thread,
  sheet,
  canCompact,
  onLimitForgotten,
}: {
  host: ThreadHost;
  current: ComputerLink;
  thread: OpenThread | null;
  /** Whichever is open. */
  sheet: string | null;
  canCompact: boolean;
  /** A sub-agent isn't limited any more. */
  onLimitForgotten?: () => void;
}): ThreadActionsProps {
  const { compose, threadActions } = host.api;
  const showToast = useToast();
  const showDone = useThreadDoneToast();
  const [isWorking, setIsWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [losesWork, setLosesWork] = useState<LosesWork | null>(null);
  // Asked for again after an answer that got lost, it's the same one.
  const sideThread = useRef<{ of: string; id: string } | null>(null);

  // What came of the last one is of no use to the next.
  const isClosed = sheet === null;
  useEffect(() => {
    if (!isClosed) return;
    setError(null);
    setLosesWork(null);
  }, [isClosed]);

  const isKnown = current.features !== null;
  const whyNoActions = whyNot(
    current,
    "thread_actions",
    "rename, finish or delete threads",
  );
  const whyNoWriting = whyNot(current, "compose", "write");
  const shared = {
    reason:
      whyNoActions ??
      whyNoWriting ??
      (isKnown ? undefined : `There's no connection to ${current.name} yet.`),
    isWorking,
    losesWork,
    error,
    onConfirmFinish: () => {},
  };
  if (!thread || !isKnown) return shared;
  const id = idOf(thread);

  const showError = (e: unknown) =>
    showToast({ type: "error", body: messageOf(e) });

  /** `fail`: what to do about it, if not only say so. */
  async function run(work: () => Promise<void>, fail?: (why: string) => void) {
    setIsWorking(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      if (fail) fail(messageOf(e));
      else {
        closeThreadActions(id);
        showError(e);
      }
    }
    setIsWorking(false);
  }

  const setDone = (isDone: boolean, confirmedTaskId?: string) =>
    run(
      async () => {
        const loses = await threadActions.setDone(id, isDone, confirmedTaskId);
        if (loses) {
          setLosesWork(loses);
          showThreadAction(id, "finish");
          return;
        }
        // Done with it, the user is back at the list, whose Done group has it.
        closeThreadActions(id, { isGone: isDone });
        if (!isDone || thread.kind !== "thread") return;
        const { taskNumber } = thread.thread;
        showDone(
          threadTitle(thread.thread),
          // Its task, and its worktree, wouldn't come back with it.
          taskNumber === null
            ? () => {
                threadActions.setDone(id, false).catch(showError);
              }
            : undefined,
        );
      },
      (why) => {
        setError(why);
        showThreadAction(id, "finish");
      },
    );

  const actions: Partial<ThreadActionsProps> = whyNoActions
    ? {}
    : {
        onRename: (title) =>
          run(async () => {
            await threadActions.rename(id, title);
            closeThreadActions(id);
          }, setError),
        onOpenSideThread: () =>
          run(async () => {
            if (sideThread.current?.of !== id) {
              sideThread.current = { of: id, id: newId() };
            }
            const sideId = sideThread.current.id;
            await threadActions.openSideThread(id, sideId);
            sideThread.current = null;
            lastSideThread.set(id, sideId);
            openFromThreadActions(id, {
              threadId: sideId,
              parentId: id,
              sheet: null,
              isNew: true,
            });
          }),
        onDoneChange: (isDone) => setDone(isDone),
        onConfirmFinish: () => setDone(true, losesWork?.task.id),
        onDelete: () =>
          run(async () => {
            await (thread.kind === "sub-agent"
              ? threadActions.deleteSubAgent(id)
              : threadActions.delete(id));
            host.drafts.forget({ threadId: id });
            closeThreadActions(id, { isGone: true });
          }),
      };
  // The computer sees these through, however long they take.
  const sayIfItRuns = (e: unknown) =>
    codeOf(e) === "timeout"
      ? showToast({ body: "It's still running on your computer." })
      : showError(e);
  const writing: Partial<ThreadActionsProps> = whyNoWriting
    ? {}
    : {
        onChangeAgent: () => showThreadAction(id, "models"),
        onClear: () =>
          run(async () => {
            await compose.clear(id).catch(sayIfItRuns);
            closeThreadActions(id);
          }),
        ...(canCompact
          ? {
              onCompact: () => {
                closeThreadActions(id);
                showToast({ body: "Compacting this thread…" });
                compose.compact(id, null).catch(sayIfItRuns);
              },
            }
          : {}),
      };
  const canForget = !whyNot(current, "usage", "dismiss usage limits");
  const limits: Partial<ThreadActionsProps> = canForget
    ? {
        onForgetLimit: () =>
          run(async () => {
            await host.api.usage.forgetLimit(id);
            onLimitForgotten?.();
            closeThreadActions(id);
          }),
      }
    : {};
  return { ...shared, ...actions, ...writing, ...limits };
}

/** Quotes a text into the thread's newest side thread, or one opened for it, and
 * goes there. Undefined when this phone can't open one. */
export function useQuoteInSideThread(
  host: ThreadHost,
  current: ComputerLink,
  threadId: string,
): ((text: string) => void) | undefined {
  const showToast = useToast();
  if (
    !current.features ||
    whyNot(current, "thread_actions", "open side threads") ||
    whyNot(current, "compose", "write")
  ) {
    return undefined;
  }

  async function quote(text: string) {
    const place = whereIsIt();
    const { sideThreads } = await host.loadRelated(threadId);
    const [newest] = [...sideThreads].sort((a, b) => b.updatedAt - a.updatedAt);
    const sideId = newest?.id ?? lastSideThread.get(threadId) ?? newId();
    if (!newest) {
      await host.api.threadActions.openSideThread(threadId, sideId);
      lastSideThread.set(threadId, sideId);
    }
    const box = { drafts: host.drafts, of: { threadId: sideId } };
    changeDraft(box, (draft) => {
      const end = draft.text.length;
      return { ...draft, text: insertQuote(draft.text, end, end, text).value };
    });
    if (!isStillAt(place)) return;
    openScreen({
      threadId: sideId,
      parentId: threadId,
      sheet: null,
      isNew: !newest,
    });
  }
  return (text) => {
    quote(text).catch((e) => showToast({ type: "error", body: messageOf(e) }));
  };
}
