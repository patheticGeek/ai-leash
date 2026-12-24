import { taskLabel } from "@ai-leash/core/text";
import type { Task } from "@ai-leash/core/types";

export const isStartable = (task: Task) =>
  !task.threadId && task.status !== "done";

// What a screen reader calls a task's card.
export const cardLabel = (task: Task) =>
  `${taskLabel(task.number)}: ${task.title}`;
