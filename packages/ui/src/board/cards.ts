import { taskLabel } from "@ai-leash/core/text";
import type { BoardTask } from "@ai-leash/core/types";

export const isStartable = (task: BoardTask) =>
  !task.threadId && task.status !== "done";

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
