import type { LosesWork } from "@ai-leash/core/host";
import type { Task } from "@ai-leash/core/types";
import { FinishTaskDialog } from "@ai-leash/ui/board";
import { type ReactNode, useState } from "react";
import { getThreads, refreshThreads } from "../../data/threads";
import { host } from "../../lib/hostApi";
import { api } from "../../lib/tauriApi";
import { useAppStore } from "../../store";

interface Pending extends LosesWork {
  // What was to be finished: a card, dropped above another, or a thread.
  of: { task: Task; beforeId: string | null } | { threadId: string };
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
      setPending({ task, changes: result.changes, of: { task, beforeId } });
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

  async function runThread(threadId: string, confirmedTaskId?: string) {
    const loses = await host.threadActions.setDone(
      threadId,
      true,
      confirmedTaskId,
    );
    if (loses) {
      setPending({ ...loses, of: { threadId } });
      return;
    }
    setPending(null);
    const { activeThreadId, openThread } = useAppStore.getState();
    await refreshThreads();
    const thread = getThreads().find((c) => c.id === threadId);
    if (thread?.taskId && threadId === activeThreadId) {
      await openThread(threadId);
    }
  }

  async function confirm() {
    if (!pending) return;
    const { of, task } = pending;
    const finishAnyway = () =>
      "task" in of
        ? run(of.task, of.beforeId, true)
        : runThread(of.threadId, task.id);
    setWorking(true);
    setError(null);
    try {
      await finishAnyway();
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
        await runThread(threadId);
      } catch (err) {
        setError(String(err));
      }
    },
    dialog,
  };
}
