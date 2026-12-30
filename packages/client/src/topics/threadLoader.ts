import { everyPage, type HostClient } from "@ai-leash/core/host";
import type {
  FoundThread,
  HostMethods,
  HostTopics,
  Thread,
  ThreadList,
} from "@ai-leash/core/types";
import {
  isToldAnew,
  type KnownThreads,
  withAnswer,
  withThreadPage,
} from "@ai-leash/core/workspace";

// The threads a host doesn't tell of by itself, which are the done ones past
// the first page: asked for, and kept with the others from then on.

export interface ThreadLoader {
  /** Loads the next page of done threads, if there's one, and those after it
   * until they have one that `isShown`. */
  loadDone: (isShown: (thread: Thread) => boolean) => Promise<void>;
  /** Has the host's answer of one thread known here, and returns that thread as
   * it is now: undefined if it's gone meanwhile, or the answer has none. */
  answered: (
    ask: () => Promise<{ thread?: Thread }>,
  ) => Promise<Thread | undefined>;
  /** The thread or sub-agent of an id, or of an id's start as `@thread:` has
   * it; neither when there's none, or more than one. */
  find: (handle: string) => Promise<FoundThread>;
  /** The ids of all that have these words, done or not. */
  search: (query: string) => Promise<string[]>;
}

/** `read` and `update`: where the app keeps what it knows of the host's
 * threads. */
export function createThreadLoader(
  host: HostClient<HostMethods, HostTopics>,
  {
    read,
    update,
  }: {
    read: () => KnownThreads;
    update: (change: (known: KnownThreads) => KnownThreads) => void;
  },
): ThreadLoader {
  let loadingDone: Promise<ThreadList> | null = null;

  async function loadDonePage(cursor: string): Promise<ThreadList> {
    const asked = read();
    const page = await host.request("threads.list", { cursor });
    update((known) => withThreadPage(known, asked, page));
    return page;
  }

  async function answered(ask: () => Promise<{ thread?: Thread }>) {
    for (;;) {
      const asked = read();
      const { thread } = await ask();
      if (isToldAnew(read(), asked)) continue;
      if (!thread) return undefined;
      update((known) => withAnswer(known, asked, [thread]));
      return read().byId.get(thread.id);
    }
  }

  return {
    answered,

    async loadDone(isShown) {
      for (;;) {
        const cursor = read().nextCursor;
        if (cursor === null) return;
        loadingDone ??= loadDonePage(cursor).finally(() => {
          loadingDone = null;
        });
        const { threads } = await loadingDone;
        // As they are now. Without it they have no place, and it's asked again.
        const { byId, nextCursor } = read();
        if (nextCursor === cursor) continue;
        const isLoaded = ({ id }: Thread) => {
          const thread = byId.get(id);
          return thread !== undefined && isShown(thread);
        };
        if (threads.some(isLoaded)) return;
      }
    },

    async find(handle) {
      let subAgent: FoundThread["subAgent"];
      const thread = await answered(async () => {
        const found = await host.request("threads.find", { handle });
        subAgent = found.subAgent;
        return found;
      });
      return thread ? { thread } : { subAgent };
    },

    async search(query) {
      for (;;) {
        const asked = read();
        const pages = await everyPage((cursor) =>
          host.request("threads.search", { query, cursor }),
        );
        if (isToldAnew(read(), asked)) continue;
        const threads = pages.flatMap((page) => page.threads);
        update((known) => withAnswer(known, asked, threads));
        return threads.map((t) => t.id);
      }
    },
  };
}
