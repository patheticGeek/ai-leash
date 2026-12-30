// How the app names another thread where it points at one: the sender of a
// message from another thread (`FromThread`), a mentioned thread's chip
// (`ThreadMentionChip`) and the `@` picker's thread rows. Pure, so the hook
// (`useThreadSource`) and the picker share it.

import type { Thread } from "../types/index.ts";
import { fuzzyFilter } from "./fuzzyMatch.ts";
import { isThreadQuery, THREAD_PREFIX, tabQueryKind } from "./mentionQuery.ts";
import { threadTasksText } from "./threadTitle.ts";

// The project thread, or a thread by its title.
export function threadSourceLabel(
  thread: Pick<Thread, "isBoard" | "title">,
): string {
  if (thread.isBoard) return "Project thread";
  return thread.title || "Untitled thread";
}

// As many threads as the file search returns files (`MAX_SEARCH_RESULTS` in
// `mentions.rs`).
const MAX_THREADS = 50;

// The threads a mention's `@query` may mean, by their names or their tasks', the
// best first.
// None for a `terminal:` or `browser:` one.
export function threadsForQuery<
  T extends Pick<Thread, "isBoard" | "title" | "taskNumber" | "linkedTasks">,
>(query: string, threads: readonly T[]): T[] {
  if (tabQueryKind(query)) return [];
  const name = isThreadQuery(query) ? query.slice(THREAD_PREFIX.length) : query;
  return fuzzyFilter(name, threads, (t) => [
    threadSourceLabel(t),
    threadTasksText(t) ?? "",
  ]).slice(0, MAX_THREADS);
}
