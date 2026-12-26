import { taskLabel } from "@ai-leash/core/text";
import type { BoardTask } from "@ai-leash/core/types";

export const isStartable = (task: BoardTask) =>
  !task.threadId && task.status !== "done";

// What a screen reader calls a task's card.
export const cardLabel = (task: BoardTask) =>
  `${taskLabel(task.number)}: ${task.title}`;
