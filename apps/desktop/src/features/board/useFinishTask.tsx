import type { Task } from "@ai-leash/core/types";
import { FinishTaskDialog, type UnfinishedWork } from "@ai-leash/ui/board";
import { type ReactNode, useState } from "react";
import { setThreadDone } from "../../data/threads";
import { api } from "../../lib/tauriApi";

interface Pending {
  work: UnfinishedWork;
  // What was asked, to be done anyway.
  asked:
    | { task: Task; beforeId: string | null }
    | { threadId: string; taskId: string };
}

// Moving a task to Done goes through here: it removes the task's worktree,
// so if that would lose uncommitted changes or unmerged commits, a dialog
// lists them first and only a confirmation goes ahead. Returns `finish`
// and the dialog to render.
export function useFinishTask(): {
  finish: (task: Task, beforeId: string | null) => Promise<void>;
  finishThread: (threadId: string) => Promise<void>;
  dialog: ReactNode;
} {
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  async function run(task: Task, beforeId: string | null, force: boolean) {
    const result = await api.finishTask(task.id, beforeId, force);
    setPending(
      result.outcome === "needsConfirmation"
        ? {
            work: { taskNumber: task.number, ...result.changes },
            asked: { task, beforeId },
          }
        : null,
    );
  }

  async function runThread(threadId: string, confirmedTaskId?: string) {
    const result = await setThreadDone(threadId, true, confirmedTaskId);
    setPending(
      result.outcome === "needs_confirmation"
        ? {
            work: result.confirmation,
            asked: { threadId, taskId: result.confirmation.taskId },
          }
        : null,
    );
  }

  async function confirm() {
    if (!pending) return;
    setWorking(true);
    setError(null);
    try {
      const { asked } = pending;
      if ("task" in asked) await run(asked.task, asked.beforeId, true);
      else await runThread(asked.threadId, asked.taskId);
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

  const dialog = (
    <FinishTaskDialog
      pending={pending?.work ?? null}
      error={error}
      isWorking={working}
      onConfirm={confirm}
      onClose={close}
    />
  );

  return {
    finish: (task, beforeId) => run(task, beforeId, false),
    finishThread: async (threadId) => {
      setError(null);
      try {
        await runThread(threadId);
      } catch (err) {
        setError(String(err));
      }
    },
    dialog,
  };
}
