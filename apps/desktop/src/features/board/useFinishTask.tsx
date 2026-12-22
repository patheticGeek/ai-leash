import type { Task, WorktreeChanges } from "@ai-leash/core/types";
import { FinishTaskDialog } from "@ai-leash/ui/board";
import { type ReactNode, useState } from "react";
import { getThreads, refreshThreads } from "../../data/threads";
import { api } from "../../lib/tauriApi";
import { useAppStore } from "../../store";

interface Pending {
  task: Task;
  beforeId: string | null;
  changes: WorktreeChanges;
  threadId?: string;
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
    if (result.outcome === "needsConfirmation") {
      setPending({ task, beforeId, changes: result.changes });
      return;
    }
    setPending(null);
    // If its thread is the one on screen, reopen it: its checkout just moved
    // from the removed worktree to the primary one.
    const { activeThreadId, openThread } = useAppStore.getState();
    if (task.threadId && task.threadId === activeThreadId) {
      await refreshThreads();
      if (getThreads().some((c) => c.id === activeThreadId)) {
        await openThread(activeThreadId);
      }
    }
  }

  async function runThread(threadId: string, confirmedTaskId: string | null) {
    const result = await api.setThreadDone(threadId, true, confirmedTaskId);
    if (result.outcome === "needsConfirmation") {
      setPending({
        task: result.task,
        beforeId: null,
        changes: result.changes,
        threadId,
      });
      return;
    }
    setPending(null);
    const { activeThreadId, openThread } = useAppStore.getState();
    await refreshThreads();
    if (
      result.task &&
      threadId === activeThreadId &&
      getThreads().some((c) => c.id === activeThreadId)
    ) {
      await openThread(activeThreadId);
    }
  }

  async function confirm() {
    if (!pending) return;
    setWorking(true);
    setError(null);
    try {
      if (pending.threadId) {
        await runThread(pending.threadId, pending.task.id);
      } else {
        await run(pending.task, pending.beforeId, true);
      }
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
      pending={pending}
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
        await runThread(threadId, null);
      } catch (err) {
        setError(String(err));
      }
    },
    dialog,
  };
}
