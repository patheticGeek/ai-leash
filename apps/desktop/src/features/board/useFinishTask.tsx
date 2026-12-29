import {
  type FinishList,
  finishList,
  markDoneLabel,
  pickedToFinish,
  tasksOfThread,
  tasksToFinish,
} from "@ai-leash/client/board";
import type { TaskMove } from "@ai-leash/core/board";
import { threadTitle } from "@ai-leash/core/text";
import type {
  BoardTask,
  FinishConfirmation,
  SetDoneResult,
} from "@ai-leash/core/types";
import { FinishTaskDialog, FinishTasksDialog } from "@ai-leash/ui/board";
import { type ReactNode, useState } from "react";
import { getThread, setThreadDone } from "../../data/threads";
import { host } from "../../lib/host";

// What's asked, and again with the task the user agreed to finish.
type Ask = (confirmedTaskId?: string) => Promise<SetDoneResult>;

// Several tasks that are finished at once, from a list.
interface Finishing extends FinishList {
  // What they have in common.
  subtitle: string;
  // Named after the thread, also once that's done.
  isThread?: boolean;
}

// Moving a task to Done goes through here: it removes the task's worktree,
// so if that would lose uncommitted changes or unmerged commits, a dialog
// lists them first and only a confirmation goes ahead. Returns `finish`
// and the dialog to render.
export function useFinishTask(): {
  // Into `epicId` too, unless that's left out, once it's really finished.
  finish: (taskId: string, to?: Partial<TaskMove>) => Promise<void>;
  finishThread: (threadId: string) => Promise<void>;
  // Asks which of these to finish, none that would lose work ticked.
  finishTasks: (tasks: readonly BoardTask[], subtitle: string) => Promise<void>;
  dialog: ReactNode;
} {
  const [pending, setPending] = useState<{
    work: FinishConfirmation;
    ask: Ask;
  } | null>(null);
  const [finishing, setFinishing] = useState<Finishing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  async function run(ask: Ask, confirmedTaskId?: string) {
    const result = await ask(confirmedTaskId);
    setPending(
      result.outcome === "needs_confirmation"
        ? { work: result.confirmation, ask }
        : null,
    );
  }

  async function confirm() {
    if (!pending) return;
    setWorking(true);
    setError(null);
    try {
      await run(pending.ask, pending.work.taskId);
    } catch (err) {
      setError(String(err));
    }
    setWorking(false);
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
        subtitle: threadTitle(thread),
        isThread: true,
      });
      return;
    }
    await run((confirmedTaskId) =>
      setThreadDone(threadId, true, confirmedTaskId),
    );
  }

  async function finishWith(list: Finishing, picked: string[]) {
    const left = await finishList(host, list, picked);
    setFinishing(
      left.threadId || left.tasks.length > 0
        ? { subtitle: list.subtitle, isThread: list.isThread, ...left }
        : null,
    );
  }

  const dialog = (
    <>
      <FinishTaskDialog
        pending={pending?.work ?? null}
        error={error}
        isWorking={working}
        onConfirm={confirm}
        onClose={close}
      />
      {finishing && (
        <FinishTasksDialog
          // What's left over is asked about anew.
          key={finishing.tasks.map((t) => `${t.id}${!!t.loss}`).join()}
          title={finishing.isThread ? "Mark as done" : "Finish tasks"}
          subtitle={finishing.subtitle}
          tasks={finishing.tasks}
          picked={pickedToFinish(finishing.tasks)}
          hasStatus={finishing.isThread}
          threadLoss={finishing.threadLoss}
          actionLabel={finishing.threadId && markDoneLabel(finishing)}
          onFinish={(picked) => finishWith(finishing, picked)}
          onClose={() => setFinishing(null)}
        />
      )}
    </>
  );

  return {
    finish: (taskId, { beforeId, epicId, isDropped } = {}) =>
      run((confirmedTaskId) =>
        host.request("board.finish_task", {
          taskId,
          epicId,
          isDropped,
          beforeTaskId: beforeId ?? undefined,
          confirmedTaskId,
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
