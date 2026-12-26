import { HostCallError } from "@ai-leash/core/host";
import type { BoardTask, TaskPatch } from "@ai-leash/core/types";
import { useCallback, useEffect, useRef, useState } from "react";
import { explain } from "./errors";
import type { ComputerHost } from "./link/computerHosts";

const patched = (task: BoardTask, patch: TaskPatch) =>
  ({
    ...task,
    ...Object.fromEntries(
      Object.entries(patch).map(([name, value]) => [name, value ?? undefined]),
    ),
  }) as BoardTask;

/** One task with all there is to it, which its board leaves out. It's read again
 * with every `version`. */
export function useTask(
  { host }: ComputerHost,
  {
    taskId,
    version,
    isOn,
  }: {
    taskId: string | null;
    /** Another one: something about its board changed. */
    version: unknown;
    isOn: boolean;
  },
) {
  const [read, setRead] = useState<BoardTask | null>(null);
  const [goneId, setGoneId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Only the last answer asked for counts, and none while a change is on its
  // way: it could be from before.
  const asked = useRef(0);
  const saving = useRef(0);

  const reload = useCallback(() => {
    if (!isOn || taskId === null) return;
    const turn = ++asked.current;
    host.request("board.task", { taskId }).then(
      ({ task }) => {
        if (asked.current !== turn || saving.current > 0) return;
        setError(null);
        setGoneId(null);
        setRead(task);
      },
      (e) => {
        if (asked.current !== turn) return;
        const isGone = e instanceof HostCallError && e.code === "not_found";
        if (isGone) setGoneId(taskId);
        else setError(explain(e));
      },
    );
  }, [host, taskId, isOn]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` says when to read it again
  useEffect(() => {
    reload();
    return () => {
      asked.current += 1;
    };
  }, [reload, version]);

  /** Shown at once. Rejects when it wasn't saved, and then it's as it was. */
  async function save(patch: TaskPatch) {
    if (taskId === null) return;
    saving.current += 1;
    setRead((was) => was && patched(was, patch));
    const settle = () => {
      saving.current -= 1;
      reload();
    };
    await host
      .request("board.update_task", { taskId, ...patch })
      .then(settle, (e) => {
        settle();
        throw e;
      });
  }

  return {
    task: read && read.id === taskId ? read : null,
    isGone: goneId !== null && goneId === taskId,
    error,
    reload,
    save,
  };
}
