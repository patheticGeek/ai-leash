import {
  type FinishList,
  finishList,
  pickedToFinish,
  tasksToFinish,
} from "@ai-leash/client/board";
import type { BoardTask } from "@ai-leash/core/types";
import { useState } from "react";
import { explain } from "./errors";
import type { ComputerHost } from "./link/computerHosts";
import { goBackFrom, isStillAt, whereIsIt } from "./useScreen";

/** Finishing several of a board's tasks at once, from a list. */
export function useFinishTasks(
  { host }: ComputerHost,
  {
    onAsk,
    onError,
  }: {
    /** Opens the sheet that shows `finishTasks`. */
    onAsk: () => void;
    /** They couldn't be asked about. */
    onError: (why: string) => void;
  },
) {
  const [asked, setAsked] = useState<{
    list: FinishList;
    subtitle: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isWorking, setIsWorking] = useState(false);

  async function ask(tasks: readonly BoardTask[], subtitle: string) {
    const place = whereIsIt();
    setError(null);
    try {
      const list = { tasks: await tasksToFinish(host, tasks) };
      setAsked({ list, subtitle });
      if (isStillAt(place)) onAsk();
    } catch (e) {
      onError(explain(e));
    }
  }

  async function finish(picked: string[]) {
    if (!asked) return;
    const place = whereIsIt();
    setIsWorking(true);
    setError(null);
    try {
      const list = await finishList(host, asked.list, picked);
      // Else there's nothing left to ask.
      if (list.tasks.length > 0) setAsked({ ...asked, list });
      else goBackFrom(place);
    } catch (e) {
      setError(explain(e));
    }
    setIsWorking(false);
  }

  return {
    askToFinish: ask,
    finishTasks: {
      asked: asked && {
        title: "Finish tasks",
        subtitle: asked.subtitle,
        tasks: asked.list.tasks,
        picked: pickedToFinish(asked.list.tasks),
      },
      isWorking,
      error,
      onFinish: (picked: string[]) => void finish(picked),
    },
  };
}
