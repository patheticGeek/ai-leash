// How the app names another thread where it points at one: the sender of a
// message from another thread (`FromThread`), a mentioned thread's chip
// (`ThreadMentionChip`) and the `@` picker's thread rows. Pure, so the hook
// (`useThreadSource`) and the picker share it.

import type { ThreadSummary } from "../types/threads.ts";
import { taskLabel } from "./taskLabel.ts";

// The project thread, a task by number and title ("Task 42 · Fix login"), or
// a thread by title.
export function threadSourceLabel(
  thread: Pick<ThreadSummary, "role" | "taskNumber" | "title">,
): string {
  if (thread.role === "project") return "Project thread";
  if (thread.taskNumber != null) {
    const title = thread.title || undefined;
    const number = taskLabel(thread.taskNumber);
    return title ? `${number} · ${title}` : number;
  }
  return thread.title || "Untitled thread";
}

// A project's name as the nav panel shows it (the recent project's name, else
// the folder's), or "No project" for a thread without one.
export function projectName(
  root: string | null,
  recentProjects: readonly { path: string; name: string }[],
): string {
  if (root === null) return "No project";
  return (
    recentProjects.find((p) => p.path === root)?.name ??
    root.split(/[\\/]/).filter(Boolean).pop() ??
    root
  );
}
