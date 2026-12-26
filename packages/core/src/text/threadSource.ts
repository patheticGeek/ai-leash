// How the app names another thread where it points at one: the sender of a
// message from another thread (`FromThread`), a mentioned thread's chip
// (`ThreadMentionChip`) and the `@` picker's thread rows. Pure, so the hook
// (`useThreadSource`) and the picker share it.

import type { Thread } from "../types/index.ts";
import { fuzzyFilter } from "./fuzzyMatch.ts";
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

// What `@thread:` starts: a query for threads only.
const THREAD_PREFIX = "thread:";

export const isThreadQuery = (query: string) => query.startsWith(THREAD_PREFIX);

// As many threads as the file search returns files (`MAX_SEARCH_RESULTS` in
// `mentions.rs`).
const MAX_THREADS = 50;

// The threads a mention's `@query` may mean, by their names, the best first.
export function threadsForQuery<
  T extends Pick<Thread, "isBoard" | "taskNumber" | "title">,
>(query: string, threads: readonly T[]): T[] {
  const name = isThreadQuery(query) ? query.slice(THREAD_PREFIX.length) : query;
  return fuzzyFilter(name, threads, (t) => [threadSourceLabel(t)]).slice(
    0,
    MAX_THREADS,
  );
}
