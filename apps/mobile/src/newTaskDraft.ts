import type { ThreadPick } from "@ai-leash/core/types";
import type { NewTaskDraft } from "@ai-leash/ui/mobile";
import { useMemo, useSyncExternalStore } from "react";

// What's written of each project's next task, until it's on the board. The
// computer hears of it only then, so it's in the phone's storage: Android ends
// the page whenever it likes.

export interface StoredTask extends NewTaskDraft {
  /** Who is to work on it, as far as that's picked. */
  pick: ThreadPick;
  /** It as it went to the computer, until that answered: sent again unchanged,
   * as after an answer that got lost, it's the same task there. */
  sent?: { taskId: string; what: string };
}

const EMPTY: StoredTask = {
  title: "",
  description: "",
  status: "todo",
  priority: null,
  size: null,
  epicId: null,
  label: "",
  issueUrl: "",
  pullRequestUrl: "",
  startsNow: false,
  pick: {},
};

const prefixOf = (computerId: string) => `new-task ${computerId} `;
const keyOf = (computerId: string, projectId: string) =>
  `${prefixOf(computerId)}${projectId}`;

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function store(key: string, value: StoredTask | null) {
  if (value === null) localStorage.removeItem(key);
  else localStorage.setItem(key, JSON.stringify(value));
  for (const listener of listeners) listener();
}

function parse(stored: string | null): StoredTask {
  try {
    return { ...EMPTY, ...JSON.parse(stored ?? "{}") };
  } catch {
    return EMPTY;
  }
}

const read = (key: string) => parse(localStorage.getItem(key));

/** The user is about to write one for that column. What they left unfinished is
 * still there. */
export function prepareNewTask(
  computerId: string,
  projectId: string,
  at: Pick<StoredTask, "status" | "epicId">,
) {
  const key = keyOf(computerId, projectId);
  const was = read(key);
  const isBegun = was.title.trim() !== "" || was.description.trim() !== "";
  store(key, { ...(isBegun ? was : EMPTY), ...at });
}

export const changeNewTask = (
  computerId: string,
  projectId: string,
  changes: Partial<StoredTask>,
) => {
  const key = keyOf(computerId, projectId);
  store(key, { ...read(key), ...changes });
};

/** It's on the board. */
export const forgetNewTask = (computerId: string, projectId: string) =>
  store(keyOf(computerId, projectId), null);

/** Of a computer that's removed. */
export function forgetNewTasks(computerId: string) {
  const prefix = prefixOf(computerId);
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(prefix)) store(key, null);
  }
}

export function useNewTaskDraft(computerId: string, projectId: string) {
  const stored = useSyncExternalStore(subscribe, () =>
    localStorage.getItem(keyOf(computerId, projectId)),
  );
  return useMemo(() => parse(stored), [stored]);
}
