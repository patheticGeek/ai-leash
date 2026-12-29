// How the app names another thread where it points at one: the sender of a
// message from another thread (`FromThread`), a mentioned thread's chip
// (`ThreadMentionChip`) and the `@` picker's thread rows. Pure, so the hook
// (`useThreadSource`) and the picker share it.

import type { Thread } from "../types/index.ts";
import { fuzzyFilter } from "./fuzzyMatch.ts";
import { isThreadQuery, THREAD_PREFIX, tabQueryKind } from "./mentionQuery.ts";
import { taskLabel } from "./taskLabel.ts";

// The project thread, a task by number and title ("Task 42 · Fix login"), or
// a thread by title.
export function threadSourceLabel(
  thread: Pick<Thread, "isBoard" | "taskNumber" | "title">,
): string {
  if (thread.isBoard) return "Project thread";
  if (thread.taskNumber !== undefined) {
    const title = thread.title || undefined;
    const number = taskLabel({ number: thread.taskNumber });
    return title ? `${number} · ${title}` : number;
  }
  return thread.title || "Untitled thread";
}

// As many threads as the file search returns files (`MAX_SEARCH_RESULTS` in
// `mentions.rs`).
const MAX_THREADS = 50;

// The threads a mention's `@query` may mean, by their names, the best first.
// None for a `terminal:` or `browser:` one.
export function threadsForQuery<
  T extends Pick<Thread, "isBoard" | "taskNumber" | "title">,
>(query: string, threads: readonly T[]): T[] {
  if (tabQueryKind(query)) return [];
  const name = isThreadQuery(query) ? query.slice(THREAD_PREFIX.length) : query;
  return fuzzyFilter(name, threads, (t) => [threadSourceLabel(t)]).slice(
    0,
    MAX_THREADS,
  );
}
