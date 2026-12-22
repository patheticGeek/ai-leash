import { taskLabel } from "@ai-leash/core/text";
import type { Task, WorktreeChanges } from "@ai-leash/core/types";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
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

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

// AlertDialog's description is plain text, so the files and commits are
// summarised in it: counts, plus the first few of each.
function describe(task: Task, changes: WorktreeChanges): string {
  const sample = (lines: string[]) =>
    lines.length === 0
      ? ""
      : ` (${lines.slice(0, 3).join(", ")}${lines.length > 3 ? ", …" : ""})`;
  const parts: string[] = [];
  if (changes.uncommitted.length > 0) {
    parts.push(
      `${plural(changes.uncommitted.length, "uncommitted file", "uncommitted files")}${sample(changes.uncommitted)}`,
    );
  }
  if (changes.unmergedCommits.length > 0) {
    parts.push(
      `${plural(changes.unmergedCommits.length, "commit", "commits")} not merged anywhere${sample(changes.unmergedCommits)}`,
    );
  }
  const consequence =
    changes.uncommitted.length > 0
      ? "Removing it deletes the uncommitted changes; its branch and commits are kept."
      : "Removing it keeps its branch, so the commits stay reachable.";
  return `${taskLabel(task.number)}'s worktree has ${parts.join(" and ")}. ${consequence} Keeping it leaves the task where it is.`;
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

  const dialog = pending ? (
    <AlertDialog
      isOpen
      onOpenChange={(open) => !open && close()}
      title={
        pending.changes.uncommitted.length > 0
          ? `Finish ${taskLabel(pending.task.number)} with uncommitted changes?`
          : `Finish ${taskLabel(pending.task.number)} with unmerged commits?`
      }
      description={
        error
          ? `${describe(pending.task, pending.changes)} Couldn't remove it: ${error}`
          : describe(pending.task, pending.changes)
      }
      cancelLabel="Keep it open"
      actionLabel="Remove worktree"
      isActionLoading={working}
      onAction={confirm}
      width={480}
    />
  ) : (
    error && (
      <AlertDialog
        isOpen
        onOpenChange={(open) => !open && setError(null)}
        title="Couldn't finish thread"
        description={error}
        actionLabel="OK"
        onAction={() => setError(null)}
      />
    )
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
