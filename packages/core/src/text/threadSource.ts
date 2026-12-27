// How the app names another thread where it points at one: the sender of a
// message from another thread (`FromThread`), a mentioned thread's chip
// (`ThreadMentionChip`) and the `@` picker's thread rows. Pure, so the hook
// (`useThreadSource`) and the picker share it.

import type { Thread } from "../types/index.ts";
import { taskLabel } from "./taskLabel.ts";

// The project thread, a task by number and title ("Task 42 · Fix login"), or
// a thread by title.
export function threadSourceLabel(
  thread: Pick<Thread, "isBoard" | "taskNumber" | "title">,
): string {
  if (thread.isBoard) return "Project thread";
  if (thread.taskNumber !== undefined) {
    const title = thread.title || undefined;
    const number = taskLabel(thread.taskNumber);
    return title ? `${number} · ${title}` : number;
  }
  return thread.title || "Untitled thread";
}
