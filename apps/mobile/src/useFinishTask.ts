import type { BoardTask, FinishConfirmation } from "@ai-leash/core/types";
import { useState } from "react";
import { explain } from "./errors";
import type { ComputerHost } from "./link/computerHosts";
import { goBackFrom, isStillAt, sheetDepth, whereIsIt } from "./useScreen";

/** Moving a task to Done, which takes its worktree: when that would lose work,
 * the user is asked first. `isDropped`: nobody is going to do it. `staysOpen`: the
 * sheet it's finished from has more to do. */
interface HowToFinish {
  isDropped?: boolean;
  staysOpen?: boolean;
}

export function useFinishTask(
  { host }: ComputerHost,
  {
    onAsk,
  }: {
    /** Opens the sheet that shows `finish`. */
    onAsk: (task: BoardTask) => void;
  },
) {
  const [asked, setAsked] = useState<{
    task: BoardTask;
    how: HowToFinish;
    work: FinishConfirmation;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isWorking, setIsWorking] = useState(false);

  async function run(
    task: BoardTask,
    how: HowToFinish,
    confirmedTaskId?: string,
  ) {
    const place = whereIsIt();
    // Asked about, that's over the sheet that stays.
    const own = confirmedTaskId ? 1 : 0;
    const steps = how.staysOpen ? own : sheetDepth();
    const ask = () => {
      if (!confirmedTaskId && isStillAt(place)) onAsk(task);
    };
    const params = {
      taskId: task.id,
      // Only then: a computer that doesn't know it would finish the task.
      ...(how.isDropped ? { isDropped: true } : {}),
      confirmedTaskId,
    };
    setIsWorking(true);
    setError(null);
    try {
      const result = await host.request("board.finish_task", params);
      if (result.outcome === "needs_confirmation") {
        setAsked({ task, how, work: result.confirmation });
        ask();
        // The sheet it was asked from has nothing left to say.
      } else goBackFrom(place, steps);
    } catch (e) {
      setError(explain(e));
      ask();
    }
    setIsWorking(false);
  }

  return {
    finishTask: (task: BoardTask, how: HowToFinish = {}) => {
      setAsked(null);
      void run(task, how);
    },
    finish: {
      pending: asked?.work ?? null,
      error,
      isWorking,
      onConfirm: () => {
        if (asked) void run(asked.task, asked.how, asked.work.taskId);
      },
    },
  };
}
