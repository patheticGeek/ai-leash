import {
  agreedTo,
  answerWorktree,
  askListToCleanUp,
  askToCleanUp,
  type FinishList,
  finishList,
  goOnWith,
  leftBehind,
  markDoneLabel,
  pickedToFinish,
  tasksOfThread,
  tasksToFinish,
  type UnfinishedWork,
  unfinishedWork,
} from "@ai-leash/client/board";
import { type TaskMove, threadsToCleanUp } from "@ai-leash/core/board";
import { askedToCleanUp, threadTitle } from "@ai-leash/core/text";
import type { BoardTask, SetDoneResult } from "@ai-leash/core/types";
import { FinishTaskDialog, FinishTasksDialog } from "@ai-leash/ui/board";
import { useToast } from "@ai-leash/ui/primitives";
import { type ReactNode, useState } from "react";
import { getThread, setThreadDone } from "../../data/threads";
import { host } from "../../lib/host";

// What's asked, and again with what the user agreed to.
type Ask = (agreed?: UnfinishedWork) => Promise<SetDoneResult>;

// Several tasks that are finished at once, from a list.
interface Finishing extends FinishList {
  // What they have in common.
  subtitle: string;
  // Named after the thread, also once that's done.
  isThread?: boolean;
  // What was ticked, while something is asked before that.
  picked?: string[];
}

// Finishing a task or a thread goes through here: it removes the worktree that
// was made for it, so if that would lose uncommitted changes or unmerged commits, or its thread
// has something to clean up, a dialog says so first and only a confirmation
// goes ahead. Returns `finish` and the dialog to render.
export function useFinishTask(): {
  // Into `epicId` too, unless that's left out, once it's really finished.
  finish: (taskId: string, to?: Partial<TaskMove>) => Promise<void>;
  finishThread: (threadId: string) => Promise<void>;
  // Asks which of these to finish, none that would lose work ticked.
  finishTasks: (tasks: readonly BoardTask[], subtitle: string) => Promise<void>;
  dialog: ReactNode;
} {
  const [pending, setPending] = useState<{
    work: UnfinishedWork;
    // Left out: it's asked before the list goes on (`finishing.picked`).
    ask?: Ask;
    threadId?: string;
  } | null>(null);
  const [finishing, setFinishing] = useState<Finishing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const showToast = useToast();

  async function run(ask: Ask, agreed?: UnfinishedWork, threadId?: string) {
    const work = unfinishedWork(await ask(agreed), threadId, agreed);
    setPending(work && { work, ask, threadId });
  }

  async function answer(how: () => Promise<void>) {
    setWorking(true);
    setError(null);
    try {
      await how();
    } catch (err) {
      setError(String(err));
    }
    setWorking(false);
  }

  const toAsk = pending?.work.threadsToCleanUp ?? [];

  async function cleanUpFirst() {
    await askToCleanUp(host, toAsk, () => crypto.randomUUID());
    setPending(null);
    showToast({ body: askedToCleanUp(toAsk.length) });
  }

  const close = () => {
    if (working) return;
    setPending(null);
    setError(null);
  };

  async function askOrFinish(threadId: string) {
    const thread = getThread(threadId);
    const tasks = thread ? await tasksOfThread(host, thread) : [];
    if (thread && tasks.length > 0) {
      setFinishing({
        threadId,
        tasks,
        threadLoss: leftBehind(thread),
        subtitle: threadTitle(thread),
        isThread: true,
      });
      return;
    }
    await run(
      (agreed) => setThreadDone(threadId, true, agreed),
      undefined,
      threadId,
    );
  }

  async function finishWith(list: Finishing, picked: string[]) {
    const left = await finishList(host, list, picked);
    const { subtitle, isThread } = list;
    if (left.asked) {
      setFinishing({ subtitle, isThread, ...left, picked });
      setPending({ work: left.asked });
      return;
    }
    setPending(null);
    setFinishing(
      left.threadId || left.tasks.length > 0
        ? {
            subtitle,
            isThread,
            ...left,
            picked: left.threadId ? picked : undefined,
          }
        : null,
    );
  }

  // With what the user agreed to.
  async function goOn(agreed: UnfinishedWork) {
    if (pending?.ask) await run(pending.ask, agreed, pending.threadId);
    else if (finishing?.picked) {
      const { subtitle, isThread, picked } = finishing;
      const list = goOnWith(finishing, agreed);
      await finishWith({ subtitle, isThread, ...list }, picked);
    }
  }

  async function cleanUpList(list: Finishing) {
    const asked = threadsToCleanUp(list.tasks, list.threadLoss);
    const left = await askListToCleanUp(host, list, () => crypto.randomUUID());
    setFinishing(left && { ...list, ...left });
    showToast({ body: askedToCleanUp(asked.length) });
  }

  const dialog = (
    <>
      <FinishTaskDialog
        pending={pending?.work ?? null}
        error={error}
        isWorking={working}
        onConfirm={() => {
          if (pending) void answer(() => goOn(pending.work));
        }}
        onPickWorktree={(isRemoved, isEveryTime) => {
          if (!pending) return;
          const { work } = pending;
          void answer(async () =>
            goOn(await answerWorktree(host, work, isRemoved, isEveryTime)),
          );
        }}
        onCleanUp={
          toAsk.length > 0 ? () => void answer(cleanUpFirst) : undefined
        }
        onClose={close}
      />
      {finishing && !pending && (
        <FinishTasksDialog
          // What's left over is asked about anew.
          key={finishing.tasks.map((t) => `${t.id}${!!t.loss}`).join()}
          title={finishing.isThread ? "Mark as done" : "Finish tasks"}
          subtitle={finishing.subtitle}
          tasks={finishing.tasks}
          picked={finishing.picked ?? pickedToFinish(finishing.tasks)}
          hasStatus={finishing.isThread}
          threadLoss={finishing.threadLoss}
          actionLabel={finishing.threadId && markDoneLabel(finishing)}
          onCleanUp={() => cleanUpList(finishing)}
          onFinish={(picked) => finishWith(finishing, picked)}
          onClose={() => setFinishing(null)}
        />
      )}
    </>
  );

  return {
    finish: (taskId, { beforeId, epicId, isDropped } = {}) =>
      run((agreed) =>
        host.request("board.finish_task", {
          taskId,
          epicId,
          isDropped,
          beforeTaskId: beforeId ?? undefined,
          confirmedTaskId: agreed?.taskId,
          pickedWorktree: agreedTo(agreed).pickedWorktree,
        }),
      ),
    finishThread: async (threadId) => {
      setError(null);
      try {
        await askOrFinish(threadId);
      } catch (err) {
        setError(String(err));
      }
    },
    finishTasks: async (tasks, subtitle) => {
      setFinishing({ tasks: await tasksToFinish(host, tasks), subtitle });
    },
    dialog,
  };
}
