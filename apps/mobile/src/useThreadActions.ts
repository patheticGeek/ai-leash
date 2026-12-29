import {
  agreedTo,
  answerWorktree,
  askListToCleanUp,
  askToCleanUp,
  type FinishList,
  finishList,
  leftBehind,
  markDoneLabel,
  pickedToFinish,
  tasksOfThread,
  type UnfinishedWork,
  unfinishedWork,
} from "@ai-leash/client/board";
import { threadsToCleanUp } from "@ai-leash/core/board";
import { supports } from "@ai-leash/core/remote";
import { askedToCleanUp, insertQuote, threadTitle } from "@ai-leash/core/text";
import type { Thread } from "@ai-leash/core/types";
import {
  type OpenThread,
  type ThreadActionsProps,
  useThreadDoneToast,
} from "@ai-leash/ui/mobile";
import { useToast } from "@ai-leash/ui/primitives";
import { useEffect, useRef, useState } from "react";
import { whyNot } from "./access";
import { explain } from "./errors";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink } from "./link/hostLink";
import { newId } from "./newId";
import { useBoard } from "./useBoard";
import {
  closeThreadActions,
  isStillAt,
  openFromThreadActions,
  openScreen,
  showThreadAction,
  whereIsIt,
} from "./useScreen";

/** `picked`: what the user ticked, while something is asked before that. */
type PickedList = FinishList & { picked?: string[] };

const idOf = (open: OpenThread) =>
  open.kind === "thread" ? open.thread.id : open.subAgent.id;

/** What the user can do to a thread itself, from its row or its own screen
 * alike: which of it this phone may, and doing it. The sheet that's open is in
 * the page's address (`useScreen`), which each of these moves on from. */
export function useThreadActions({
  computer,
  current,
  thread,
  sheet,
  canCompact,
}: {
  computer: ComputerHost;
  current: ComputerLink;
  thread: OpenThread | null;
  /** Whichever is open. */
  sheet: string | null;
  canCompact: boolean;
}): ThreadActionsProps {
  const { host, loader, drafts } = computer;
  const showToast = useToast();
  const showDone = useThreadDoneToast();
  const [isWorking, setIsWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [losesWork, setLosesWork] = useState<UnfinishedWork | null>(null);
  const [finishing, setFinishing] = useState<PickedList | null>(null);
  // Asked for again after an answer that got lost, it's the same one.
  const sideThread = useRef<{ of: string; id: string } | null>(null);

  // What came of the last one is of no use to the next.
  const isClosed = sheet === null;
  useEffect(() => {
    if (!isClosed) return;
    setError(null);
    setLosesWork(null);
    setFinishing(null);
  }, [isClosed]);

  const projectId = thread?.kind === "thread" ? thread.thread.projectId : null;
  const canLink =
    !!projectId &&
    current.methods !== null &&
    !whyNot(current, "threads.link_tasks", "link tasks");
  const projectBoard = useBoard(computer, projectId ?? "", {
    isOn: canLink && sheet === "linked-tasks",
  });

  const isKnown = current.methods !== null;
  const whyNoActions = whyNot(
    current,
    "threads.rename",
    "rename, finish or delete threads",
  );
  const whyNoWriting = whyNot(current, "threads.send", "write");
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
  const threadId = idOf(thread);

  const showError = (e: unknown) =>
    showToast({ type: "error", body: explain(e) });

  /** `fail`: what to do about it, if not only say so. */
  async function run(work: () => Promise<void>, fail?: (why: string) => void) {
    setIsWorking(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      if (fail) fail(explain(e));
      else {
        closeThreadActions(threadId);
        showError(e);
      }
    }
    setIsWorking(false);
  }

  /** Done with it, the user is back at the list, whose Done group has it. */
  function onDone(hasFinishedTasks = false) {
    closeThreadActions(threadId, { isGone: true });
    if (thread?.kind !== "thread") return;
    const undone = { threadId, isDone: false };
    // Tasks, and a worktree that was removed, wouldn't come back with it.
    const { taskNumber, worktreePath } = thread.thread;
    const canUndo =
      !hasFinishedTasks && taskNumber === undefined && !worktreePath;
    showDone(
      threadTitle(thread.thread),
      canUndo
        ? () => {
            host.request("threads.set_done", undone).catch(showError);
          }
        : undefined,
    );
  }

  const setDone = (isDone: boolean, agreed?: UnfinishedWork | null) =>
    run(
      async () => {
        const params = { threadId, isDone, ...agreedTo(agreed) };
        const result = await host.request("threads.set_done", params);
        const work = unfinishedWork(result, threadId, agreed);
        if (work) {
          setLosesWork(work);
          showThreadAction(threadId, "finish");
          return;
        }
        if (isDone) onDone();
        else closeThreadActions(threadId);
      },
      (why) => {
        setError(why);
        showThreadAction(threadId, "finish");
      },
    );

  /** With the other tasks it works on, if the user wants to. */
  async function askOrSetDone() {
    if (thread?.kind !== "thread" || !supports(current, "board.finish_tasks")) {
      return setDone(true);
    }
    let isAlone = false;
    await run(async () => {
      const tasks = await tasksOfThread(host, thread.thread);
      isAlone = tasks.length === 0;
      if (isAlone) return;
      const threadLoss = leftBehind(thread.thread);
      setFinishing({ threadId, tasks, threadLoss });
      showThreadAction(threadId, "finish-tasks");
    });
    if (isAlone) await setDone(true);
  }

  async function finishWith(list: FinishList, picked: string[]) {
    const left = await finishList(host, list, picked);
    if (left.threadLoss?.askedWorktree) {
      setLosesWork(left.threadLoss);
      setFinishing({ ...list, picked });
      showThreadAction(threadId, "finish");
    } else if (left.threadId || left.tasks.length > 0) {
      setLosesWork(null);
      setFinishing({ ...left, picked: left.threadId ? picked : undefined });
      showThreadAction(threadId, "finish-tasks");
    } else onDone(picked.length > 0);
  }

  const finishPicked = (picked: string[]) =>
    run(async () => {
      if (finishing) await finishWith(finishing, picked);
    }, setError);

  /** Goes on with what it was asked over. */
  async function pickWorktree(isRemoved: boolean, isEveryTime: boolean) {
    if (!losesWork) return;
    let agreed = losesWork;
    let isAnswered = false;
    await run(async () => {
      agreed = await answerWorktree(host, losesWork, isRemoved, isEveryTime);
      isAnswered = true;
      if (finishing?.picked) {
        const list = { ...finishing, threadLoss: agreed };
        await finishWith(list, finishing.picked);
      }
    }, setError);
    if (isAnswered && !finishing?.picked) await setDone(true, agreed);
  }

  /** Has the agent clean up, instead of what it's asked over. */
  const cleanUp = () =>
    run(async () => {
      await askToCleanUp(host, [threadId], newId);
      closeThreadActions(threadId);
      showToast({ body: askedToCleanUp() });
    }, setError);

  const cleanUpList = () =>
    run(async () => {
      if (!finishing) return;
      const asked = threadsToCleanUp(finishing.tasks, finishing.threadLoss);
      const left = await askListToCleanUp(host, finishing, newId);
      showToast({ body: askedToCleanUp(asked.length) });
      if (left) setFinishing(left);
      else closeThreadActions(threadId);
    }, setError);

  const linkTask = (taskId: string, isLinked: boolean) =>
    run(async () => {
      await host.request("threads.link_tasks", {
        threadId,
        link: isLinked ? [taskId] : [],
        unlink: isLinked ? [] : [taskId],
      });
    }, setError);

  const actions: Partial<ThreadActionsProps> = whyNoActions
    ? {}
    : {
        onRename: (title) =>
          run(async () => {
            await host.request("threads.rename", { threadId, title });
            closeThreadActions(threadId);
          }, setError),
        onOpenSideThread: () =>
          run(async () => {
            if (sideThread.current?.of !== threadId) {
              sideThread.current = { of: threadId, id: newId() };
            }
            const sideThreadId = sideThread.current.id;
            await loader.answered(() =>
              host.request("threads.open_side", { threadId, sideThreadId }),
            );
            sideThread.current = null;
            openFromThreadActions(threadId, {
              threadId: sideThreadId,
              parentId: null,
              sheet: null,
            });
          }),
        onDoneChange: (isDone) =>
          void (isDone ? askOrSetDone() : setDone(false)),
        onConfirmFinish: () => setDone(true, losesWork),
        onPickWorktree: (isRemoved, isEveryTime) =>
          void pickWorktree(isRemoved, isEveryTime),
        onDelete: () =>
          run(async () => {
            await host.request("threads.delete", { threadId });
            drafts.forget({ threadId });
            closeThreadActions(threadId, { isGone: true });
          }),
      };
  const tasks: Partial<ThreadActionsProps> = {
    finishTasks: {
      asked:
        finishing && thread.kind === "thread"
          ? {
              title: "Mark as done",
              subtitle: threadTitle(thread.thread),
              tasks: finishing.tasks,
              picked: finishing.picked ?? pickedToFinish(finishing.tasks),
              hasStatus: true,
              threadLoss: finishing.threadLoss,
              actionLabel: finishing.threadId && markDoneLabel(finishing),
            }
          : null,
      onFinish: (picked) => void finishPicked(picked),
      onCleanUp: whyNoWriting ? undefined : () => void cleanUpList(),
    },
    linkedTasks:
      canLink && projectId
        ? {
            tasks: projectBoard.board?.tasks ?? null,
            error: error ?? projectBoard.error,
            onLink: (taskId, isLinked) => void linkTask(taskId, isLinked),
            onOpenTask: (taskId) =>
              openFromThreadActions(threadId, {
                taskId,
                projectId,
                sheet: null,
              }),
          }
        : undefined,
  };
  const writing: Partial<ThreadActionsProps> = whyNoWriting
    ? {}
    : {
        onCleanUp: () => void cleanUp(),
        onChangeAgent: () => showThreadAction(threadId, "models"),
        onClear: () =>
          run(async () => {
            await host.request("threads.clear", { threadId });
            closeThreadActions(threadId);
          }),
        ...(canCompact
          ? {
              onCompact: () => {
                closeThreadActions(threadId);
                host.request("threads.compact", { threadId }).catch(showError);
              },
            }
          : {}),
      };
  const canForget = !whyNot(
    current,
    "usage.forget_limit",
    "dismiss usage limits",
  );
  const limits: Partial<ThreadActionsProps> = canForget
    ? {
        onForgetLimit: () =>
          run(async () => {
            await host.request("usage.forget_limit", { threadId });
            closeThreadActions(threadId);
          }),
      }
    : {};
  return {
    ...shared,
    ...actions,
    ...tasks,
    ...writing,
    ...limits,
  };
}

/** Quotes a text into the thread's newest side thread, or one opened for it, and
 * goes there. Undefined when this phone can't open one. */
export function useQuoteInSideThread(
  { host, loader, drafts }: ComputerHost,
  current: ComputerLink,
  threadId: string,
  sideThreads: readonly Thread[],
): ((text: string) => void) | undefined {
  const showToast = useToast();
  if (
    current.methods === null ||
    whyNot(current, "threads.open_side", "open side threads") ||
    whyNot(current, "threads.send", "write")
  ) {
    return undefined;
  }

  async function quote(text: string) {
    const place = whereIsIt();
    // The latest is the first.
    const [newest] = sideThreads;
    const sideThreadId = newest?.id ?? newId();
    if (!newest) {
      await loader.answered(() =>
        host.request("threads.open_side", { threadId, sideThreadId }),
      );
    }
    drafts.change({ threadId: sideThreadId }, (draft) => {
      const end = draft.text.length;
      return { ...draft, text: insertQuote(draft.text, end, end, text).value };
    });
    if (!isStillAt(place)) return;
    openScreen({ threadId: sideThreadId, parentId: null, sheet: null });
  }
  return (text) => {
    quote(text).catch((e) => showToast({ type: "error", body: explain(e) }));
  };
}
