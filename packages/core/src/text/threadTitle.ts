import type { LinkedTask } from "../types/index.ts";
import { taskSearchText } from "./taskLabel.ts";

// What a thread is called wherever it's named: its title alone. The tasks it
// works on aren't part of it.
export function threadTitle(thread: { title?: string | null }): string {
  return thread.title || "New thread";
}

// What a search finds a thread by besides its title: its tasks, however they're
// written. An older computer only tells of the one it was started for.
export function threadTasksText({
  linkedTasks,
  taskNumber,
}: {
  linkedTasks?: LinkedTask[];
  taskNumber?: number;
}): string | undefined {
  const own = taskNumber === undefined ? [] : [{ number: taskNumber }];
  return (linkedTasks ?? own).map(taskSearchText).join(" ") || undefined;
}
