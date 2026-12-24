import type { Task, TaskPatch } from "@ai-leash/core/types";
import { useCallback, useEffect, useRef, useState } from "react";
import { messageOf } from "./errors";
import type { TaskDetails, ThreadHost } from "./host/threadHosts";

/** One task with all there is to it, read again with every `version`. */
export function useTask(
  { api, tasks }: ThreadHost,
  {
    projectId,
    taskId,
    version,
    isOn,
  }: {
    projectId: string;
    taskId: string;
    /** Another one: something about its board changed. */
    version: unknown;
    isOn: boolean;
  },
) {
  const [details, setDetails] = useState<TaskDetails | null>(null);
  const [isGone, setIsGone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Only the last answer asked for counts, and none while a change is on its
  // way: it could be from before.
  const asked = useRef(0);
  const saving = useRef(0);

  const read = useCallback(() => {
    if (!isOn) return;
    const turn = ++asked.current;
    tasks.load(projectId, taskId).then(
      (next) => {
        if (asked.current !== turn || saving.current > 0) return;
        setError(null);
        setIsGone(next === null);
        if (next) setDetails(next);
      },
      (e) => {
        if (asked.current === turn) setError(messageOf(e));
      },
    );
  }, [tasks, projectId, taskId, isOn]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` says when to read it again
  useEffect(() => {
    read();
    return () => {
      asked.current += 1;
    };
  }, [read, version]);

  /** Shown at once. Rejects when it wasn't saved, and then it's as it was. */
  async function save(patch: TaskPatch) {
    saving.current += 1;
    setDetails(
      (was) => was && { ...was, task: { ...was.task, ...patch } as Task },
    );
    const settle = () => {
      saving.current -= 1;
      read();
    };
    await api.board.updateTask(taskId, patch).then(settle, (e) => {
      settle();
      throw e;
    });
  }

  return { details, isGone, error, reload: read, save };
}
