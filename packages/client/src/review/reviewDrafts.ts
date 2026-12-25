import type {
  HostComment,
  HostSubscription,
  ReviewApi,
} from "@ai-leash/core/host";
import type { ReviewComment } from "@ai-leash/core/workspace";

/** A thread's review comments that aren't sent yet. */
export interface ReviewDraftsState {
  /** In the order they were left. What there was stays while the host can't be
   * reached. */
  comments: readonly HostComment[];
  /** Until then `comments` being empty says nothing. */
  isLoaded: boolean;
  /** Why there are none, or none newer. */
  error: string | null;
}

/** The comments of one host's threads. A change shows once the host has it, and
 * rejects with what the user is to know: whoever wrote it still has it then. */
export interface ReviewDrafts {
  getState: (threadId: string) => ReviewDraftsState;
  /** Follows the thread's until it's closed. */
  subscribe: (threadId: string, listener: () => void) => () => void;
  /** Reads them again: where their lines are changes with the files. */
  reload: (threadId: string) => void;
  add: (threadId: string, comment: ReviewComment) => Promise<void>;
  edit: (threadId: string, id: string, body: string) => Promise<void>;
  /** Shown at once, and undone if it fails. */
  remove: (threadId: string, ids: readonly string[]) => Promise<void>;
}

export const NO_DRAFTS: ReviewDraftsState = {
  comments: [],
  isLoaded: false,
  error: null,
};

interface Drafts {
  state: ReviewDraftsState;
  listeners: Set<() => void>;
  subscription: HostSubscription | null;
  /** Only the last answer asked for counts, and none while a change is on its
   * way: it could be from before. */
  asked: number;
  changing: number;
}

type Comments = readonly HostComment[];

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Made once per host: all that show a thread's comments share them. */
export function createReviewDrafts(host: ReviewApi): ReviewDrafts {
  const threads = new Map<string, Drafts>();

  function draftsOf(threadId: string): Drafts {
    const known = threads.get(threadId);
    if (known) return known;
    const drafts: Drafts = {
      state: NO_DRAFTS,
      listeners: new Set(),
      subscription: null,
      asked: 0,
      changing: 0,
    };
    threads.set(threadId, drafts);
    return drafts;
  }

  function show(drafts: Drafts, state: Partial<ReviewDraftsState>) {
    drafts.state = { ...drafts.state, ...state };
    for (const listener of drafts.listeners) listener();
  }

  function read(threadId: string) {
    const drafts = draftsOf(threadId);
    const turn = ++drafts.asked;
    const isLate = () => drafts.asked !== turn || drafts.changing > 0;
    host.listComments(threadId).then(
      (comments) => {
        if (!isLate()) show(drafts, { comments, isLoaded: true, error: null });
      },
      (e) => {
        if (!isLate()) show(drafts, { error: messageOf(e) });
      },
    );
  }

  /** `work`, with no answer from before it shown meanwhile. */
  async function change(threadId: string, work: () => Promise<void>) {
    const drafts = draftsOf(threadId);
    drafts.changing += 1;
    try {
      await work();
    } finally {
      drafts.changing -= 1;
      if (drafts.changing === 0) read(threadId);
    }
  }

  function put(threadId: string, next: (comments: Comments) => Comments) {
    const drafts = draftsOf(threadId);
    show(drafts, { comments: next(drafts.state.comments) });
  }

  return {
    getState: (threadId) => threads.get(threadId)?.state ?? NO_DRAFTS,
    subscribe: (threadId, listener) => {
      const drafts = draftsOf(threadId);
      drafts.listeners.add(listener);
      if (!drafts.subscription) {
        const again = () => read(threadId);
        drafts.subscription = host.subscribeComments(threadId, again, again);
        // One that won't say what changes may still have them.
        drafts.subscription.ready.then(again, again);
      }
      return () => {
        drafts.listeners.delete(listener);
        if (drafts.listeners.size > 0) return;
        drafts.subscription?.close();
        drafts.subscription = null;
      };
    },
    reload: read,
    add: (threadId, comment) =>
      change(threadId, async () => {
        await host.addComment(threadId, comment);
        put(threadId, (comments) => [...comments, comment]);
      }),
    edit: (threadId, id, body) =>
      change(threadId, async () => {
        await host.editComment(threadId, id, body);
        put(threadId, (comments) =>
          comments.map((c) => (c.id === id ? { ...c, body } : c)),
        );
      }),
    remove: (threadId, ids) =>
      change(threadId, async () => {
        const isGone = (c: HostComment) => ids.includes(c.id);
        const gone = draftsOf(threadId).state.comments.filter(isGone);
        put(threadId, (comments) => comments.filter((c) => !isGone(c)));
        try {
          await host.deleteComments(threadId, ids);
        } catch (e) {
          put(threadId, (comments) =>
            [...comments, ...gone].sort((a, b) => a.createdAt - b.createdAt),
          );
          throw e;
        }
      }),
  };
}
