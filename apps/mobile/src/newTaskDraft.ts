import type { TaskAgentSettings } from "@ai-leash/core/types";
import type { NewTaskDraft } from "@ai-leash/ui/mobile";
import { useMemo, useSyncExternalStore } from "react";
import { parseStored, store, storedKey, subscribeStored } from "./stored";

// What's written of each project's next task, kept on the phone until it's on
// the board.

export interface StoredTask extends NewTaskDraft {
  agent: TaskAgentSettings;
}

const EMPTY: StoredTask = {
  title: "",
  description: "",
  status: "todo",
  priority: null,
  size: null,
  epicId: null,
  startsNow: false,
  agent: {},
};

const keyOf = (computerId: string, projectId: string) =>
  storedKey(computerId, `new task ${projectId}`);

const parse = (stored: string | null) => parseStored(stored, EMPTY);

/** The user is about to write one for that column. What they left unfinished is
 * still there. */
export function prepareNewTask(
  computerId: string,
  projectId: string,
  at: Pick<StoredTask, "status" | "epicId">,
) {
  const key = keyOf(computerId, projectId);
  const was = parse(localStorage.getItem(key));
  const isBegun = was.title.trim() !== "" || was.description.trim() !== "";
  store(key, { ...(isBegun ? was : EMPTY), ...at });
}

export const changeNewTask = (
  computerId: string,
  projectId: string,
  changes: Partial<StoredTask>,
) => {
  const key = keyOf(computerId, projectId);
  store(key, { ...parse(localStorage.getItem(key)), ...changes });
};

/** It's on the board. */
export const forgetNewTask = (computerId: string, projectId: string) =>
  store(keyOf(computerId, projectId), null);

export function useNewTaskDraft(computerId: string, projectId: string) {
  const stored = useSyncExternalStore(subscribeStored, () =>
    localStorage.getItem(keyOf(computerId, projectId)),
  );
  return useMemo(() => parse(stored), [stored]);
}
