import type { HostClient } from "@ai-leash/core/host";
import {
  applyThreadEvents,
  askingOlderItems,
  EMPTY_THREAD_STATE,
  type KeptThread,
  keptThread,
  openedThread,
  type PendingMessage,
  restoredThread,
  type ThreadState,
  withOlderItems,
  withPending,
} from "@ai-leash/core/transcript";
import type { HostMethods, HostTopics, ThreadItem } from "@ai-leash/core/types";

// Each open thread of one host as that tells of it (the topic `thread`, see
// `docs/features/threads.md`), kept outside React rather than in the view that
// shows it. That's what lets a thread in the background be paused: React's
// `<Activity mode="hidden">` tears down a hidden view's effects, but following
// a thread isn't one, so the reply keeps landing here and the thread shows all
// of it when it's shown again. While hidden it doesn't re-render at all: its
// subscription is an effect too.
//
// A stream lives while something holds it (`retain`): the view reading it,
// which also starts it (`useThreadStream`), and whatever else wants it kept.
// When the last one lets go it stops following and its state is dropped;
// opening the thread again has the host tell it anew.

/** What an error banner says (`TranscriptNotices` in `@ai-leash/ui`). */
export interface ErrorNotice {
  id: string;
  message: string;
}

export interface ThreadStreamState extends ThreadState {
  // Until this is true an empty `entries` means "not told yet", not "no
  // messages": a transcript holds off on its empty state until then.
  isLoaded: boolean;
  // Why the host doesn't tell of the thread, if it doesn't; the transcript
  // shows it with a Try again (`reload`).
  loadError: string | null;
  // The page before what's there (`loadOlder`): on its way, or why it didn't
  // come.
  isLoadingOlder: boolean;
  olderError: string | null;
  // What the error banners say: the host's (`info.errors`) but for those that
  // were dismissed, then what the view reports itself (a failed send,
  // `/clear`, …), kept here so one that arrives while the thread is hidden is
  // still there when it's shown.
  errors: readonly ErrorNotice[];
  // The host's that were dismissed, by id.
  dismissed: readonly number[];
  ownError: ErrorNotice | null;
  // With `KeptThreads`: when what's here was last kept as the thread was then,
  // in epoch ms. Null until it is.
  keptAt: number | null;
}

const EMPTY_STATE: ThreadStreamState = {
  ...EMPTY_THREAD_STATE,
  isLoaded: false,
  loadError: null,
  isLoadingOlder: false,
  olderError: null,
  errors: [],
  dismissed: [],
  ownError: null,
  keptAt: null,
};

// What a thread with no id yet (a still-unsent new thread) reads.
export const NEW_THREAD_STATE: ThreadStreamState = {
  ...EMPTY_STATE,
  isLoaded: true,
};

// How long a thread that's loaded ahead is held for what shows it to take over
// (`load`).
const HOLD_MS = 1000;

/** Where an app keeps threads, to show them while their host can't be
 * reached. */
export interface KeptThreads {
  /** Null: there's no copy of it. */
  read: (id: string) => Promise<KeptCopy | null>;
  write: (id: string, copy: KeptCopy) => void;
}

export type KeptCopy = KeptThread & { keptAt: number };

export interface ThreadStreams {
  /** A thread's current state, for `useSyncExternalStore`. */
  getState: (id: string) => ThreadStreamState;
  /** Like `getState`, but null for a thread nothing has opened. */
  peek: (id: string) => ThreadStreamState | null;
  subscribe: (id: string, listener: () => void) => () => void;
  /** Holds the thread's stream open until the returned release is called;
   * `start` also has it follow the thread if it doesn't yet. */
  retain: (id: string, options: { start: boolean }) => () => void;
  /** Follows the thread ahead of its being shown, so that it's there at once.
   * Resolves when it is, or can't be; whoever shows it has a moment from then
   * to hold it. */
  load: (id: string) => Promise<void>;
  /** Loads the page before what the thread has so far, if there's one. */
  loadOlder: (id: string) => Promise<void>;
  /** All of a thread, however long. */
  loadWhole: (id: string) => Promise<readonly ThreadItem[]>;
  /** The transcript's Try again, after the host didn't tell it. */
  reload: (id: string) => void;
  /** A new thread's first message just gave it an id: there's nothing to wait
   * for before showing it. */
  startNew: (id: string) => void;

  // These are for an open thread; one that's already closed is left alone, not
  // made again.
  /** Shows what the user just sent until the host has saved it, or with null no
   * longer does. */
  setPending: (id: string, message: PendingMessage | null) => void;
  /** Shows an error of the app's own in the thread, in place of its last one;
   * null: that's over. */
  setError: (id: string, error: string | null) => void;
  /** Takes the thread's error `errorId` away, or all it shows. */
  dismissErrors: (id: string, errorId?: string) => void;

  /** Keeps the open threads as they are now: nothing more is told of them for a
   * while, as when the connection is lost or the app is put away. */
  keep: () => void;
}

interface ThreadStream {
  id: string;
  state: ThreadStreamState;
  refs: number;
  // Stops following the thread, once it does (`retain` with `start`).
  unfollow: (() => void) | null;
  // The host told it since the last `keep`: what's here is the thread as it is.
  isTold: boolean;
}

/** The threads of one host. An app has one of these per host it talks to. */
export function createThreadStreams(
  host: HostClient<HostMethods, HostTopics>,
  kept?: KeptThreads,
): ThreadStreams {
  const streams = new Map<string, ThreadStream>();
  // Per id rather than per stream, so a subscriber outlives a stream being
  // dropped and made again.
  const subscribers = new Map<string, Set<() => void>>();

  function notify(id: string) {
    for (const listener of subscribers.get(id) ?? []) listener();
  }

  function patch(stream: ThreadStream, changes: Partial<ThreadStreamState>) {
    if (streams.get(stream.id) !== stream) return;
    const before = stream.state;
    const next = { ...before, ...changes };
    if (
      next.info.errors !== before.info.errors ||
      next.dismissed !== before.dismissed ||
      next.ownError !== before.ownError
    ) {
      next.errors = shownErrors(next);
    }
    stream.state = next;
    notify(stream.id);
  }

  function create(id: string, state: ThreadStreamState): ThreadStream {
    const stream = { id, state, refs: 0, unfollow: null, isTold: false };
    streams.set(id, stream);
    return stream;
  }

  const streamFor = (id: string) => streams.get(id) ?? create(id, EMPTY_STATE);
  const getState = (id: string) => streamFor(id).state;

  function subscribe(id: string, listener: () => void) {
    let set = subscribers.get(id);
    if (!set) {
      set = new Set();
      subscribers.set(id, set);
    }
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0 && subscribers.get(id) === set) subscribers.delete(id);
    };
  }

  function retain(id: string, { start }: { start: boolean }): () => void {
    const stream = streamFor(id);
    stream.refs++;
    if (start && !stream.unfollow) follow(stream);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      stream.refs--;
      // After this commit's effects: a remount holding the same thread (a
      // per-thread key, StrictMode's double effects) takes it straight back.
      queueMicrotask(() => {
        if (stream.refs > 0 || streams.get(id) !== stream) return;
        write(stream);
        stream.unfollow?.();
        streams.delete(id);
        notify(id);
      });
    };
  }

  /** @return when, if there was something to keep */
  function write(stream: ThreadStream): number | null {
    if (!kept || !stream.isTold) return null;
    const keptAt = Date.now();
    kept.write(stream.id, { ...keptThread(stream.state), keptAt });
    return keptAt;
  }

  // The copy there is, unless the host is quicker.
  function restore(stream: ThreadStream) {
    if (!kept || stream.state.isLoaded) return;
    kept.read(stream.id).then(
      (copy) => {
        if (!copy || stream.state.isLoaded) return;
        const { keptAt, ...thread } = copy;
        patch(stream, {
          ...restoredThread(stream.state, thread),
          isLoaded: true,
          keptAt,
        });
      },
      () => {},
    );
  }

  function follow(stream: ThreadStream) {
    stream.unfollow?.();
    stream.unfollow = host.subscribe(
      "thread",
      { threadId: stream.id },
      {
        onState: (snapshot) => {
          patch(stream, {
            ...openedThread(stream.state, snapshot),
            isLoaded: true,
            loadError: null,
          });
          stream.isTold = true;
          write(stream);
        },
        onEvents: (events) => {
          const next = applyThreadEvents(stream.state, events);
          if (next) patch(stream, next);
          // Something is missing: have it told anew.
          else follow(stream);
        },
        onError: (error) =>
          patch(stream, { isLoaded: true, loadError: String(error) }),
      },
    );
    restore(stream);
  }

  function load(id: string): Promise<void> {
    const release = retain(id, { start: true });
    return new Promise((resolve) => {
      const check = () => {
        if (!getState(id).isLoaded) return;
        unsubscribe();
        setTimeout(release, HOLD_MS);
        resolve();
      };
      const unsubscribe = subscribe(id, check);
      check();
    });
  }

  async function loadOlder(id: string): Promise<void> {
    const stream = streams.get(id);
    const cursor = stream?.state.nextCursor;
    if (!stream || !cursor || stream.state.isLoadingOlder) return;
    patch(stream, {
      ...askingOlderItems(stream.state),
      isLoadingOlder: true,
      olderError: null,
    });
    try {
      const page = await host.request("threads.page", { threadId: id, cursor });
      const next = withOlderItems(stream.state, page);
      patch(stream, { ...next, isLoadingOlder: false });
      if (!next) follow(stream);
    } catch (e) {
      patch(stream, {
        missed: null,
        isLoadingOlder: false,
        olderError: String(e),
      });
    }
  }

  async function loadWhole(id: string): Promise<readonly ThreadItem[]> {
    const release = retain(id, { start: true });
    try {
      await load(id);
      for (;;) {
        const { items, nextCursor, loadError, olderError } = getState(id);
        const error = loadError ?? olderError;
        if (error) throw new Error(error);
        if (nextCursor === null) return items;
        await loadOlder(id);
      }
    } finally {
      release();
    }
  }

  return {
    getState,
    peek: (id) => streams.get(id)?.state ?? null,
    subscribe,
    retain,
    load,
    loadOlder,
    loadWhole,

    reload(id) {
      const stream = streams.get(id);
      if (!stream?.unfollow) return;
      patch(stream, { isLoaded: false, loadError: null });
      follow(stream);
    },

    startNew(id) {
      const existing = streams.get(id);
      if (existing) patch(existing, { isLoaded: true });
      else create(id, NEW_THREAD_STATE);
    },

    setPending(id, message) {
      const stream = streams.get(id);
      if (stream) patch(stream, withPending(stream.state, message));
    },

    keep() {
      for (const stream of streams.values()) {
        const keptAt = write(stream);
        if (keptAt === null) continue;
        stream.isTold = false;
        patch(stream, { keptAt });
      }
    },

    setError(id, error) {
      const stream = streams.get(id);
      if (!stream || (error === null && !stream.state.ownError)) return;
      patch(stream, { ownError: error === null ? null : ownError(error) });
    },

    dismissErrors(id, errorId) {
      const stream = streams.get(id);
      if (!stream) return;
      const { errors, info, dismissed, ownError } = stream.state;
      const isGone = (shown: string) =>
        errorId === undefined
          ? errors.some((e) => e.id === shown)
          : shown === errorId;
      patch(stream, {
        // Those that are over needn't be remembered.
        dismissed: (info.errors ?? [])
          .map((e) => e.id)
          .filter((told) => dismissed.includes(told) || isGone(String(told))),
        ownError: ownError && isGone(ownError.id) ? null : ownError,
      });
    },
  };
}

function shownErrors(state: ThreadStreamState): ErrorNotice[] {
  const { info, dismissed, ownError } = state;
  const told = info.errors ?? [];
  const shown = told
    .filter(({ id }) => !dismissed.includes(id))
    .map(({ id, message }) => ({ id: String(id), message }));
  // A send that fails because its turn did is told by the host too.
  const isOwn = ownError && told.every((e) => e.message !== ownError.message);
  return isOwn ? [...shown, ownError] : shown;
}

let ownErrors = 0;

/** An error of the app's own, which gets an id here. */
export function ownError(message: string): ErrorNotice {
  ownErrors += 1;
  return { id: `own:${ownErrors}`, message };
}
