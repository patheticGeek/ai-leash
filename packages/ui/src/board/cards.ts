import { threadsOf } from "@ai-leash/core/board";
import { taskLabel } from "@ai-leash/core/text";
import type { BoardTask, LinkedThread } from "@ai-leash/core/types";

export const isStartable = (task: BoardTask) =>
  !task.threadId && task.status !== "done";

// What one of them is called.
export const threadName = ({ title }: LinkedThread) => title ?? "New thread";

// Of its threads, those with a turn running, by when that started. Null: it
// isn't known since when.
export const workingSince = (
  task: BoardTask,
  workingThreads: Readonly<Record<string, number | null>>,
): number | null | undefined =>
  threadsOf(task)
    .map(({ id }) => workingThreads[id])
    .find((since) => since !== undefined);

const DAY = 86_400;

// How many days a task that waits hasn't been touched, from the first on.
export function untouchedDays(task: BoardTask, nowMs: number): number | null {
  if (task.status === "in_progress" || task.status === "done") return null;
  const days = Math.floor((nowMs / 1000 - task.updatedAt) / DAY);
  return days > 0 ? days : null;
}

export const daysText = (days: number) =>
  `${days} ${days === 1 ? "day" : "days"}`;

// What a screen reader calls a task's card.
export const cardLabel = (task: BoardTask) =>
  `${taskLabel(task)}: ${task.title}`;

const PLACES = [
  { key: "issueUrl", name: "issue" },
  { key: "pullRequestUrl", name: "pull request" },
] as const;

// The places a task links to, for a menu.
export const taskPlaces = (task: BoardTask) =>
  PLACES.flatMap(({ key, name }) => {
    const url = task[key];
    return url ? [{ id: key, label: `Open ${name}`, url }] : [];
  });
