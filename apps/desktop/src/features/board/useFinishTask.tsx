import {
  finishTasks,
  pickedToFinish,
  type TaskToFinish,
  tasksToFinish,
} from "@ai-leash/client/board";
import type { TaskMove } from "@ai-leash/core/board";
import { threadTitle } from "@ai-leash/core/text";
import type {
  BoardTask,
  FinishConfirmation,
  SetDoneResult,
  Thread,
} from "@ai-leash/core/types";
import { FinishTaskDialog, FinishTasksDialog } from "@ai-leash/ui/board";
import { type ReactNode, useState } from "react";
import { loadTask } from "../../data/board";
import { getThread, setThreadDone } from "../../data/threads";
import { host } from "../../lib/host";

// What's asked, and again with the task the user agreed to finish.
type Ask = (confirmedTaskId?: string) => Promise<SetDoneResult>;

// Several tasks that are finished at once, from a list.
interface Finishing {
  tasks: TaskToFinish[];
  // What they have in common.
  subtitle: string;
  // The thread that's marked done with them. Left out once it is.
  thread?: Thread;
  // Named after the thread, also once it's done.
  isThread?: boolean;
}

// The tasks to offer when `thread` is marked done: those it works on that
// aren't done, unless that's only the one it was started for, which is
// finished with it anyway.
async function tasksOfThread(thread: Thread): Promise<TaskToFinish[]> {
  const others = (thread.linkedTasks ?? []).filter(
    (task) => task.id !== thread.taskId,
  );
  if (others.length === 0) return [];
  const tasks = await Promise.all(
    (thread.linkedTasks ?? []).map((task) => loadTask(task.id)),
  );
  const open = tasks.filter((task) => task.status !== "done");
  if (open.every((task) => task.id === thread.taskId)) return [];
  return tasksToFinish(
    host,
    open.map((task) => ({ ...task, isLocked: task.id === thread.taskId })),
  );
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
    const tasks = thread ? await tasksOfThread(thread) : [];
    if (thread && tasks.length > 0) {
      setFinishing({
        thread,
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

  // The thread first: what its own task would lose was already agreed to in the
  // list, and a refusal leaves the others as they are.
  async function finishWith(list: Finishing, picked: string[]) {
    const { thread, tasks } = list;
    const own = tasks.find((task) => task.isLocked);
    if (thread) {
      const confirmed = own?.loss ? own.id : undefined;
      const result = await setThreadDone(thread.id, true, confirmed);
      if (result.outcome === "needs_confirmation") {
        const loss = result.confirmation;
        setFinishing({
          ...list,
          tasks: tasks.map((task) => (task === own ? { ...task, loss } : task)),
        });
        return;
      }
    }
    const others = tasks.filter((task) => task !== own);
    const left = await finishTasks(
      host,
      others,
      picked.filter((id) => id !== own?.id),
    );
    setFinishing(
      left.length > 0 ? { ...list, tasks: left, thread: undefined } : null,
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
          actionLabel={finishing.thread && "Mark as done"}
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
