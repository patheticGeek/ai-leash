import type { FinishConfirmation, SetDoneResult } from "@ai-leash/core/types";
import { FinishTaskDialog } from "@ai-leash/ui/board";
import { type ReactNode, useState } from "react";
import { setThreadDone } from "../../data/threads";
import { host } from "../../lib/host";

// What's asked, and again with the task the user agreed to finish.
type Ask = (confirmedTaskId?: string) => Promise<SetDoneResult>;

// Moving a task to Done goes through here: it removes the task's worktree,
// so if that would lose uncommitted changes or unmerged commits, a dialog
// lists them first and only a confirmation goes ahead. Returns `finish`
// and the dialog to render.
export function useFinishTask(): {
  // Into `epicId` too, unless that's left out, once it's really finished.
  finish: (
    taskId: string,
    beforeId: string | null,
    epicId?: string | null,
  ) => Promise<void>;
  finishThread: (threadId: string) => Promise<void>;
  dialog: ReactNode;
} {
  const [pending, setPending] = useState<{
    work: FinishConfirmation;
    ask: Ask;
  } | null>(null);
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
    finish: (taskId, beforeId, epicId) =>
      run((confirmedTaskId) =>
        host.request("board.finish_task", {
          taskId,
          beforeTaskId: beforeId ?? undefined,
          epicId,
          confirmedTaskId,
        }),
      ),
    finishThread: async (threadId) => {
      setError(null);
      try {
        await run((confirmedTaskId) =>
          setThreadDone(threadId, true, confirmedTaskId),
        );
      } catch (err) {
        setError(String(err));
      }
    },
    dialog,
  };
}
