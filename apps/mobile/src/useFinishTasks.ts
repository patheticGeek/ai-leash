import {
  askListToCleanUp,
  type FinishList,
  finishList,
  pickedToFinish,
  tasksToFinish,
} from "@ai-leash/client/board";
import { threadsToCleanUp } from "@ai-leash/core/board";
import { askedToCleanUp } from "@ai-leash/core/text";
import type { BoardTask } from "@ai-leash/core/types";
import { useToast } from "@ai-leash/ui/primitives";
import { useState } from "react";
import { explain } from "./errors";
import type { ComputerHost } from "./link/computerHosts";
import { newId } from "./newId";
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
  const showToast = useToast();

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

  /** `work` resolves to what's left of the list, null if nothing is. */
  async function run(
    work: (list: FinishList) => Promise<FinishList | null>,
    whenOver?: (list: FinishList) => void,
  ) {
    if (!asked) return;
    const place = whereIsIt();
    setIsWorking(true);
    setError(null);
    try {
      const list = await work(asked.list);
      if (list) setAsked({ ...asked, list });
      else {
        goBackFrom(place);
        if (whenOver) whenOver(asked.list);
      }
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
      onFinish: (picked: string[]) =>
        void run(async (list) => {
          const left = await finishList(host, list, picked);
          return left.tasks.length > 0 ? left : null;
        }),
      onCleanUp: () =>
        void run(
          (list) => askListToCleanUp(host, list, newId),
          ({ tasks }) => {
            const count = threadsToCleanUp(tasks).length;
            showToast({ body: askedToCleanUp(count) });
          },
        ),
    },
  };
}
