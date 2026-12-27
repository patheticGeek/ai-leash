// The host's threads as a client knows them: the topic `threads`
// (`ThreadList`, then `ThreadsEvent`s), and the pages of done ones it asked
// for since. Pure, so whoever follows the topic only has to keep the result.

import type {
  DoneCount,
  Thread,
  ThreadList,
  ThreadsEvent,
} from "../types/index.ts";

export interface KnownThreads {
  // Every one the host told of. `listedThreads` are those for a list.
  byId: ReadonlyMap<string, Thread>;
  // All that are done, loaded or not.
  done: DoneCount;
  // For the next page of done threads (`threads.list`), if there's one.
  nextCursor: string | null;
  // Where the pages so far end, while there are more.
  loadedTo: Pick<Thread, "id" | "updatedAt"> | null;
  // Where a thread without a project runs.
  homePath: string;
  // How often the host told something: all of it, of a thread (gone ones too)
  // and of `done` for the last time. What it answers can have been read before
  // it told of a change, and come after.
  told: number;
  allToldAt: number;
  toldAt: ReadonlyMap<string, number>;
  doneToldAt: number;
}

export const NO_THREADS: KnownThreads = {
  byId: new Map(),
  done: { count: 0, taskCount: 0 },
  nextCursor: null,
  loadedTo: null,
  homePath: "",
  told: 0,
  allToldAt: 0,
  toldAt: new Map(),
  doneToldAt: 0,
};

// The end of the pages, once this one is in.
function pageEnd({ threads, nextCursor }: ThreadList) {
  const last = threads.findLast((t) => t.isDone);
  return {
    nextCursor: nextCursor ?? null,
    loadedTo: nextCursor && last ? last : null,
  };
}

const withRows = (
  byId: KnownThreads["byId"],
  rows: readonly Thread[],
): KnownThreads["byId"] =>
  new Map([...byId, ...rows.map((t) => [t.id, t] as const)]);

/** The topic's state. It replaces everything known so far. */
export function knownThreads(
  list: ThreadList,
  before: KnownThreads = NO_THREADS,
): KnownThreads {
  const told = before.told + 1;
  return {
    ...NO_THREADS,
    byId: withRows(NO_THREADS.byId, list.threads),
    done: list.done,
    homePath: list.homePath,
    told,
    allToldAt: told,
    ...pageEnd(list),
  };
}

/** Whether all was told since `asked`: an answer to what was asked then can
 * have what's gone, and nothing says so. It has to be asked again. */
export const isToldAnew = (known: KnownThreads, asked: KnownThreads): boolean =>
  known.allToldAt > asked.told;

/** With the threads of an answer, but for those the host told of since
 * `asked`, which is what was known then. */
export function withAnswer(
  known: KnownThreads,
  asked: KnownThreads,
  threads: readonly Thread[],
): KnownThreads {
  if (isToldAnew(known, asked)) return known;
  const isLatest = ({ id }: Thread) =>
    (known.toldAt.get(id) ?? 0) <= asked.told;
  return { ...known, byId: withRows(known.byId, threads.filter(isLatest)) };
}

/** With the page at the `nextCursor` of `asked`, unless it's there already or
 * has no place any more. */
export function withThreadPage(
  known: KnownThreads,
  asked: KnownThreads,
  page: ThreadList,
): KnownThreads {
  if (known.nextCursor !== asked.nextCursor || isToldAnew(known, asked)) {
    return known;
  }
  return {
    ...withAnswer(known, asked, page.threads),
    done: known.doneToldAt > asked.told ? known.done : page.done,
    ...pageEnd(page),
  };
}

/** With one more, or one as it is now. */
export const withThread = (
  known: KnownThreads,
  thread: Thread,
): KnownThreads => ({ ...known, byId: withRows(known.byId, [thread]) });

export function withThreadsEvents(
  known: KnownThreads,
  events: readonly ThreadsEvent[],
): KnownThreads {
  const byId = new Map(known.byId);
  const toldAt = new Map(known.toldAt);
  const told = known.told + 1;
  let { done, doneToldAt } = known;
  for (const event of events) {
    if (event.type === "changed") {
      byId.set(event.thread.id, event.thread);
      toldAt.set(event.thread.id, told);
    } else if (event.type === "removed") {
      byId.delete(event.threadId);
      toldAt.set(event.threadId, told);
    } else if (event.type === "done") {
      done = event.done;
      doneToldAt = told;
    }
  }
  return { ...known, byId, done, told, toldAt, doneToldAt };
}

/** Those a list has: no side threads, which are in their main one's tabs, and
 * of the done ones what the pages so far hold. One from further on can be
 * known by itself, but listing it would leave a gap before it. */
export function listedThreads({ byId, loadedTo }: KnownThreads): Thread[] {
  // The host's order: the latest first, then by id.
  const isLoaded = ({ id, updatedAt }: Thread) =>
    !loadedTo ||
    updatedAt > loadedTo.updatedAt ||
    (updatedAt === loadedTo.updatedAt && id <= loadedTo.id);
  return [...byId.values()].filter(
    (t) => t.mainThreadId === undefined && (!t.isDone || isLoaded(t)),
  );
}
