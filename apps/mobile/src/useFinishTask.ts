import type { LosesWork } from "@ai-leash/core/host";
import type { Task } from "@ai-leash/core/types";
import { useState } from "react";
import { messageOf } from "./errors";
import type { ThreadHost } from "./host/threadHosts";
import { goBackFrom, isStillAt, sheetDepth, whereIsIt } from "./useScreen";

/** Moving a task to Done, which takes its worktree: when that would lose work,
 * the user is asked first. */
export function useFinishTask(
  { api }: ThreadHost,
  {
    onAsk,
  }: {
    /** Opens the sheet that shows `finish`. */
    onAsk: (task: Task) => void;
  },
) {
  const [asked, setAsked] = useState<{
    task: Task;
    changes: LosesWork["changes"];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isWorking, setIsWorking] = useState(false);

  async function run(task: Task, isConfirmed: boolean) {
    const place = whereIsIt();
    const ask = () => {
      if (!isConfirmed && isStillAt(place)) onAsk(task);
    };
    setIsWorking(true);
    setError(null);
    try {
      const changes = await api.board.finishTask(task.id, { isConfirmed });
      if (changes) {
        setAsked({ task, changes });
        ask();
        // The sheet it was asked from has nothing left to say.
      } else goBackFrom(place, sheetDepth());
    } catch (e) {
      setError(messageOf(e));
      ask();
    }
    setIsWorking(false);
  }

  return {
    finishTask: (task: Task) => {
      setAsked(null);
      void run(task, false);
    },
    finish: {
      pending: asked,
      error,
      isWorking,
      onConfirm: () => {
        if (asked) void run(asked.task, true);
      },
    },
  };
}
