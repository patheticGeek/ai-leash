import type { TaskAgentSettings } from "@ai-leash/core/types";
import type { NewTaskDraft } from "@ai-leash/ui/mobile";
import { useMemo, useSyncExternalStore } from "react";
import { draftKey, storeDraft, subscribeDrafts } from "./drafts";

// What's written of each project's next task, kept as a message's draft is
// (`drafts.ts`): until it's on the board.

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

// No thread has this for its id.
const keyOf = (computerId: string, projectId: string) =>
  draftKey(computerId, `new task ${projectId}`);

function parse(stored: string | null): StoredTask {
  try {
    return { ...EMPTY, ...JSON.parse(stored ?? "{}") };
  } catch {
    return EMPTY;
  }
}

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
  storeDraft(key, { ...(isBegun ? was : EMPTY), ...at });
}

export const changeNewTask = (
  computerId: string,
  projectId: string,
  changes: Partial<StoredTask>,
) => {
  const key = keyOf(computerId, projectId);
  storeDraft(key, { ...parse(localStorage.getItem(key)), ...changes });
};

/** It's on the board. */
export const forgetNewTask = (computerId: string, projectId: string) =>
  storeDraft(keyOf(computerId, projectId), null);

export function useNewTaskDraft(computerId: string, projectId: string) {
  const stored = useSyncExternalStore(subscribeDrafts, () =>
    localStorage.getItem(keyOf(computerId, projectId)),
  );
  return useMemo(() => parse(stored), [stored]);
}
