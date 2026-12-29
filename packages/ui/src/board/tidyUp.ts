import type { BoardEpic, BoardTask } from "@ai-leash/core/types";
import { untouchedDays } from "./cards";

// One epic's tasks to look at, or of those without one.
export interface TidyGroup {
  key: string;
  epic?: BoardEpic;
  tasks: { task: BoardTask; days: number }[];
}

// The tasks in Todo and Backlog nobody has touched for a day or more, longest
// first, by epic: the one with the oldest task first.
export function tidyGroups(
  tasks: readonly BoardTask[],
  epics: readonly BoardEpic[],
  nowMs: number,
): TidyGroup[] {
  const groups = new Map<string, TidyGroup>();
  const waiting = tasks
    .filter((t) => t.status === "todo" || t.status === "backlog")
    .toSorted((a, b) => a.updatedAt - b.updatedAt || a.number - b.number);
  for (const task of waiting) {
    const days = untouchedDays(task, nowMs);
    if (days === null) continue;
    const key = task.epicId ?? "none";
    const group = groups.get(key) ?? {
      key,
      epic: epics.find((e) => e.id === task.epicId),
      tasks: [],
    };
    group.tasks.push({ task, days });
    groups.set(key, group);
  }
  return [...groups.values()];
}
