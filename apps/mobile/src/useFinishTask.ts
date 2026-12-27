import type { BoardTask, FinishConfirmation } from "@ai-leash/core/types";
import { useState } from "react";
import { explain } from "./errors";
import type { ComputerHost } from "./link/computerHosts";
import { goBackFrom, isStillAt, whereIsIt } from "./useScreen";

/** Moving a task to Done, which takes its worktree: when that would lose work,
 * the user is asked first. */
export function useFinishTask(
  { host }: ComputerHost,
  {
    hasSheet,
    onAsk,
  }: {
    /** One is open, which closes once it's done. */
    hasSheet: boolean;
    /** Opens the sheet that shows `finish`. */
    onAsk: (task: BoardTask) => void;
  },
) {
  const [asked, setAsked] = useState<{
    task: BoardTask;
    work: FinishConfirmation;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isWorking, setIsWorking] = useState(false);

  async function run(task: BoardTask, confirmedTaskId?: string) {
    const place = whereIsIt();
    const ask = () => {
      if (!confirmedTaskId && isStillAt(place)) onAsk(task);
    };
    setIsWorking(true);
    setError(null);
    try {
      const result = await host.request("board.finish_task", {
        taskId: task.id,
        confirmedTaskId,
      });
      if (result.outcome === "needs_confirmation") {
        setAsked({ task, work: result.confirmation });
        ask();
      } else if (hasSheet) goBackFrom(place);
    } catch (e) {
      setError(explain(e));
      ask();
    }
    setIsWorking(false);
  }

  return {
    finishTask: (task: BoardTask) => {
      setAsked(null);
      void run(task);
    },
    finish: {
      pending: asked?.work ?? null,
      error,
      isWorking,
      onConfirm: () => {
        if (asked) void run(asked.task, asked.work.taskId);
      },
    },
  };
}
