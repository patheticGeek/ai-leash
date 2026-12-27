import { threadIdsForHandle } from "@ai-leash/core/text";
import type {
  FoundThread,
  SetDoneResult,
  StartThreadParams,
  Thread,
  ThreadList,
  ThreadsEvent,
} from "@ai-leash/core/types";
import {
  isToldAnew,
  type KnownThreads,
  knownThreads,
  listedThreads,
  NO_THREADS,
  withAnswer,
  withThread,
  withThreadPage,
  withThreadsEvents,
} from "@ai-leash/core/workspace";
import {
  keepPreviousData,
  queryOptions,
  skipToken,
  useQuery,
} from "@tanstack/react-query";
import { host } from "../lib/host";
import { queryClient } from "../lib/queryClient";
import { qk } from "./keys";

// The host's threads, which it tells this window of whenever one changes
// (`bootThreads`): nothing here fetches them, but for the pages of done ones
// (`loadDoneThreads`) and one that's looked up (`findThread`).
const KNOWN = queryOptions<KnownThreads>({
  queryKey: qk.threads,
  queryFn: skipToken,
  gcTime: Number.POSITIVE_INFINITY,
});

function known(): KnownThreads {
  return queryClient.getQueryData<KnownThreads>(qk.threads) ?? NO_THREADS;
}

function setKnown(threads: KnownThreads): void {
  queryClient.setQueryData(qk.threads, threads);
}

const NONE: Thread[] = [];
const NO_IDS: string[] = [];

/** Every thread for a list: those that aren't done, and the done ones loaded
 * so far. */
export function useThreads(): Thread[] {
  return useQuery({ ...KNOWN, select: listedThreads }).data ?? NONE;
}

/** The same, for code outside React. */
export const getThreads = (): Thread[] => listedThreads(known());

/** One thread's row, listed or not: a side thread's too. Undefined for one the
 * host didn't tell of, which `useFoundThread` looks up. */
export function useThreadRow(
  id: string | null | undefined,
): Thread | undefined {
  const { data } = useQuery({
    ...KNOWN,
    select: ({ byId }) => (id ? byId.get(id) : undefined),
  });
  return data;
}

export const getThread = (id: string): Thread | undefined =>
  known().byId.get(id);

/** Of the threads known here, the ids a handle (`@thread:<handle>`) can mean. */
export function useIdsForHandle(handle: string): string[] {
  const { data } = useQuery({
    ...KNOWN,
    select: ({ byId }) => threadIdsForHandle(handle, [...byId.keys()]),
  });
  return data ?? NO_IDS;
}

/** `useThreadRow` for several threads, in `ids`' order. */
export function useThreadRows(
  ids: readonly string[],
): readonly (Thread | undefined)[] {
  const { data } = useQuery({
    ...KNOWN,
    select: ({ byId }) => ids.map((id) => byId.get(id)),
  });
  return data ?? NONE;
}

/** When a thread's turn started (epoch ms), while one runs. */
export const runningSinceMs = (thread: Thread | undefined): number | null =>
  thread?.runningSince === undefined ? null : thread.runningSince * 1000;

const NOBODY: Record<string, number> = {};

/** Of these threads, those with a turn running, each with when it started. */
export function useWorkingThreads(
  ids: readonly string[],
): Record<string, number> {
  const { data } = useQuery({
    ...KNOWN,
    select: ({ byId }) =>
      Object.fromEntries(
        ids.flatMap((id) => {
          const since = runningSinceMs(byId.get(id));
          return since === null ? [] : [[id, since] as const];
        }),
      ),
  });
  return data ?? NOBODY;
}

/** How many threads are done, whether they're loaded or not. */
export function useDoneThreads() {
  const { data = NO_THREADS } = useQuery(KNOWN);
  return { ...data.done, hasMore: data.nextCursor !== null };
}

/** Where a thread without a project runs, on the host. */
export const getHomePath = (): string => known().homePath;

interface ThreadsListener {
  onChanged?: (thread: Thread, before: Thread | undefined) => void;
  onRemoved?: (threadId: string) => void;
  // The host told the list from the start. One it doesn't have may be gone,
  // or done long ago.
  onToldAnew?: () => void;
}
const listeners = new Set<ThreadsListener>();

/** Hears of each change once it can be read here. */
export function listenToThreads(listener: ThreadsListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Follows the threads for as long as the page is there. Resolves once they
 * are. */
export async function bootThreads(): Promise<void> {
  await new Promise<void>((resolve) => {
    host.subscribe(
      "threads",
      {},
      {
        onState: (list) => {
          const before = known();
          let next = knownThreads(list, before);
          // The host doesn't have these yet.
          for (const id of making.keys()) {
            const row = before.byId.get(id);
            if (row && !next.byId.has(id)) next = withThread(next, row);
          }
          setKnown(next);
          resolve();
          for (const { onChanged, onToldAnew } of listeners) {
            for (const [id, row] of next.byId) {
              onChanged?.(row, before.byId.get(id));
            }
            onToldAnew?.();
          }
        },
        onEvents,
        // The window is still good for the rest.
        onError: (error) => {
          console.error(error);
          resolve();
        },
      },
    );
  });
}

function onEvents(events: ThreadsEvent[]): void {
  const { byId } = known();
  setKnown(withThreadsEvents(known(), events));
  const latest = new Map<string, Thread>();
  for (const event of events) {
    if (event.type === "changed") {
      const { thread } = event;
      const before = latest.get(thread.id) ?? byId.get(thread.id);
      latest.set(thread.id, thread);
      for (const { onChanged } of listeners) onChanged?.(thread, before);
    } else if (event.type === "removed") {
      // Whoever looked it up asks again.
      void queryClient.invalidateQueries({
        queryKey: qk.foundThread(event.threadId),
      });
      for (const { onRemoved } of listeners) onRemoved?.(event.threadId);
    }
  }
}

let loadingDone: Promise<ThreadList> | null = null;

async function loadDonePage(cursor: string): Promise<ThreadList> {
  const asked = known();
  const page = await host.request("threads.list", { cursor });
  setKnown(withThreadPage(known(), asked, page));
  return page;
}

/** Loads the next page of done threads, if there's one, and those after it
 * until they have one that `isShown`. */
export async function loadDoneThreads(
  isShown: (thread: Thread) => boolean,
): Promise<void> {
  for (;;) {
    const cursor = known().nextCursor;
    if (cursor === null) return;
    loadingDone ??= loadDonePage(cursor).finally(() => {
      loadingDone = null;
    });
    const { threads } = await loadingDone;
    // As they are now. Without it they have no place, and it's asked again.
    const { byId, nextCursor } = known();
    if (nextCursor === cursor) continue;
    const isLoaded = ({ id }: Thread) => {
      const thread = byId.get(id);
      return thread !== undefined && isShown(thread);
    };
    if (threads.some(isLoaded)) return;
  }
}

// Has the host's answer of one thread known here, and returns that thread as it
// is now: undefined if it's gone meanwhile, or the answer has none.
async function askForThread(
  ask: () => Promise<{ thread?: Thread }>,
): Promise<Thread | undefined> {
  for (;;) {
    const asked = known();
    const { thread } = await ask();
    if (isToldAnew(known(), asked)) continue;
    if (thread) setKnown(withAnswer(known(), asked, [thread]));
    return thread && getThread(thread.id);
  }
}

/** The thread or sub-agent of an id, or of an id's start as `@thread:` has it;
 * neither when there's none, or more than one. */
export async function findThread(handle: string): Promise<FoundThread> {
  let subAgent: FoundThread["subAgent"];
  const thread = await askForThread(async () => {
    const found = await host.request("threads.find", { handle });
    subAgent = found.subAgent;
    return found;
  });
  return thread ? { thread } : { subAgent };
}

export const foundThreadQuery = (handle: string) => {
  const queryKey = qk.foundThread(handle);
  const told = () => queryClient.getQueryData<FoundThread>(queryKey);
  return queryOptions<FoundThread>({
    queryKey,
    queryFn: async () => {
      const before = told();
      const found = await findThread(handle);
      // The host may have told of a sub-agent meanwhile (`data/subAgents.ts`).
      const now = told();
      return now && now !== before ? now : found;
    },
  });
};

/** `findThread` for what's on screen, asking only for one that isn't known.
 * Undefined until it's answered. */
export function useFoundThread(
  handle: string | null | undefined,
): FoundThread | undefined {
  const row = useThreadRow(handle);
  const { data } = useQuery({
    ...foundThreadQuery(handle ?? ""),
    enabled: !!handle && !row,
  });
  // As it is now: it can have changed since it was found, or be gone.
  const foundRow = useThreadRow(data?.thread?.id);
  if (row) return { thread: row };
  if (!data?.thread) return data;
  return foundRow ? { thread: foundRow } : {};
}

/** The threads the composer's `@` picker offers in a thread, or in a new one
 * of this project: asked for each time it opens. */
export function useMentionThreads(
  threadId: string | null,
  projectId: string | undefined,
  isOpen: boolean,
): Thread[] {
  const params = threadId ? { threadId } : { projectId };
  const { data } = useQuery({
    queryKey: qk.mentionThreads(params),
    queryFn: () => host.request("composer.mentionable_threads", params),
    enabled: isOpen,
    staleTime: 0,
    placeholderData: keepPreviousData,
  });
  return data?.threads ?? NONE;
}

// Threads that are listed here already while the host still makes them.
const making = new Map<string, Promise<unknown>>();

// Those started here with a new worktree, until the host has told which.
const awaitingWorktree = new Set<string>();

/** Whether this window asked for the new worktree a thread turned out to be in.
 * Told once. */
export const takeNewWorktree = (id: string) => awaitingWorktree.delete(id);

/** Starts a thread. It's listed at once, before the host has it: ask for
 * anything in it only once `threadMade` says so. If it can't be started, this
 * rejects and it isn't there any more. */
export async function startThread(params: StartThreadParams): Promise<void> {
  const { threadId: id, projectId, worktreePath, pick } = params;
  setKnown(
    withThread(known(), {
      id,
      projectId,
      worktreePath,
      pick,
      state: "idle",
      updatedAt: Math.floor(Date.now() / 1000),
    }),
  );
  if (params.newWorktree) awaitingWorktree.add(id);
  const made = host.request("threads.start", params);
  making.set(id, made);
  try {
    await made;
  } catch (e) {
    awaitingWorktree.delete(id);
    const gone = { type: "removed" as const, threadId: id };
    setKnown(withThreadsEvents(known(), [gone]));
    throw e;
  } finally {
    making.delete(id);
  }
}

/** Resolves when the host has the thread, and rejects if it can't be made. */
export async function threadMade(id: string): Promise<void> {
  await making.get(id);
}

/** Opens a side thread of `mainThreadId`, making it if it isn't there. */
export async function openSideThread(
  mainThreadId: string,
  sideThreadId: string,
): Promise<Thread> {
  const params = { threadId: mainThreadId, sideThreadId };
  const thread = await askForThread(() =>
    host.request("threads.open_side", params),
  );
  if (!thread) throw new Error("This side thread was just deleted.");
  return thread;
}

/** Opens the thread of a project's board, making it if it isn't there. */
export async function openBoardThread(projectId: string): Promise<Thread> {
  const thread = await askForThread(() =>
    host.request("board.open_thread", { projectId }),
  );
  if (!thread) throw new Error("This project was just removed.");
  return thread;
}

/** Marks a thread as done or not, which can need the user's word for what
 * finishing its task loses. */
export const setThreadDone = (
  threadId: string,
  isDone: boolean,
  confirmedTaskId?: string,
): Promise<SetDoneResult> =>
  host.request("threads.set_done", { threadId, isDone, confirmedTaskId });

/** Ends what a thread or a sub-agent is doing. */
export async function stopThread(threadId: string): Promise<void> {
  await host.request("threads.stop", { threadId });
}

/** Deletes a thread or a sub-agent, with everything that's its own. */
export async function deleteThread(threadId: string): Promise<void> {
  await host.request("threads.delete", { threadId });
}
