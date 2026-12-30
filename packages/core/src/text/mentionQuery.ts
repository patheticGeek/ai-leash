// What a mention's `@query` asks the `@` menu for: a `thread:`, `terminal:` or
// `browser:` one lists that kind only.

import { fuzzyFilter } from "./fuzzyMatch.ts";

/** What `@thread:` starts: a query for threads only. */
export const THREAD_PREFIX = "thread:";

export type TabQueryKind = "terminal" | "browser";

// As many as of files and of threads.
const MAX_TABS = 50;

export const isThreadQuery = (query: string) => query.startsWith(THREAD_PREFIX);

/** The kind of tab a query asks for alone: `@terminal:` or `@browser:` and on. */
export function tabQueryKind(query: string): TabQueryKind | null {
  if (query.startsWith("terminal:")) return "terminal";
  return query.startsWith("browser:") ? "browser" : null;
}

/** Whether files are searched for `query`: it names no other kind. */
export const isFileQuery = (query: string) =>
  !isThreadQuery(query) && tabQueryKind(query) === null;

/** The terminals or Browser tabs `query` may mean, by their names, the best
 * first; all of them for their kind's own name, half typed or whole (`@term`,
 * `@browser:`). */
export function tabsForQuery<T extends { name: string }>(
  kind: TabQueryKind,
  query: string,
  items: readonly T[],
): T[] {
  const asked = tabQueryKind(query);
  if (isThreadQuery(query) || (asked && asked !== kind)) return [];
  const prefix = `${kind}:`;
  if (prefix.startsWith(query)) return items.slice(0, MAX_TABS);
  const name = asked ? query.slice(prefix.length) : query;
  return fuzzyFilter(name, items, (item) => [item.name]).slice(0, MAX_TABS);
}
