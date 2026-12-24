import type { HostApi, HostSubscription } from "@ai-leash/core/host";
import {
  addSubAgentThread,
  applyEntriesEvent,
  applySubAgentEvent,
  changesEntries,
  EMPTY_THREAD_STATE,
  type EntriesUpdate,
  type Entry,
  isSubAgentEvent,
  messagesToEntries,
  NO_PLANS,
  type PanelEntry,
  plansFromMessages,
  SUB_AGENT_EVENT_TYPES,
  type SubAgentStartPayload,
  subAgentPromptEntry,
  type ThreadEvent,
  type ThreadState,
  type ThreadUsage,
  threadStateChanges,
  threadUsage,
} from "@ai-leash/core/transcript";
import type { PersistedMessage } from "@ai-leash/core/types";
import { createFrameBatcher, type FrameBatcher } from "./frameBatch";

// Each open thread's live state — its transcript and everything else the
// `thread://{threadId}/...` event stream drives (see
// `docs/features/threads.md`) — kept here, outside React, rather than in the
// component that shows it. That's what lets the desktop pause a thread tab in
// the background (`pauseWhenHidden` in its `tabKinds.ts`): React's
// `<Activity mode="hidden">` tears down a hidden tab's effects, but these
// listeners aren't effects, so the reply keeps landing here and the thread
// shows all of it when it's shown again. While hidden it doesn't re-render at
// all: its store subscription is an effect too.
//
// A stream lives while something holds it (`retain`): the component reading
// it (`useThreadStream`), which also starts it, and whatever keeps it while
// that's hidden. When the last one lets go — the tab closes, or another
// thread takes its place — its listeners go and its state is dropped; opening
// it again reloads it from the host.
//
// One `createThreadStreams` per host: the desktop has one, the phone one for
// each computer.

// What the `thread://{id}/...` events drive (`ThreadState`, applied by
// `@ai-leash/core/transcript`'s `threadEvents.ts`, which documents each
// field), plus whether the saved transcript has loaded. `error` also takes
// whatever the app reports (a failed send, `/clear`, …), kept here so one
// that arrives while the thread is hidden is still there when it's shown.
export interface ThreadStreamState extends ThreadState {
  // Until this is true an empty `entries` means "not loaded yet", not "no
  // messages" — `ThreadTranscript` holds off on its empty state until then.
  historyLoaded: boolean;
  // Why the saved transcript couldn't be read, if it couldn't; the
  // transcript shows it with a Try again (`reloadHistory`).
  historyError: string | null;
}

const EMPTY_STATE: ThreadStreamState = {
  ...EMPTY_THREAD_STATE,
  historyLoaded: false,
  historyError: null,
};

// What a thread with no id yet (a still-unsent new thread) reads.
export const NEW_THREAD_STATE: ThreadStreamState = {
  ...EMPTY_STATE,
  historyLoaded: true,
};

// What a stream needs of the app around it, or tells it.
export interface ThreadStreamsOptions {
  // Whether a turn runs in the thread now. One opened mid-turn is read again
  // when the turn ends (`resyncOnDone`).
  isRunning: (threadId: string) => boolean;
  // A title the agent itself picked.
  onTitle?: (threadId: string, title: string) => void;
  // Takes the live transcripts of the sub-agents a thread starts, which
  // aren't part of its own state. Without it they aren't followed.
  onSubAgentEntries?: (
    subThreadId: string,
    update: (prev: Entry[]) => Entry[],
  ) => void;
  // Transcripts the app read ahead: `peek` for the first paint, `forget` once
  // the stream has taken one, so a later open reads a fresh one.
  prefetched?: {
    peek: (threadId: string) => PersistedMessage[] | undefined;
    forget: (threadId: string) => void;
  };
  // What to do with a saved transcript that comes after the first live
  // events. Off: they stay alone on screen, and it's dropped. On: it goes
  // above them, and the turn's end reads it all again, as the last message
  // can be in both. For a host over the network, where the read is slow.
  keepsLateHistory?: boolean;
}

interface ThreadStream {
  id: string;
  state: ThreadStreamState;
  refs: number;
  // Began as a new thread: there's no history to load, then or after its
  // first message gave it an id (that message is already in `entries`).
  newThread: boolean;
  // Its listeners and loads, once started (`retain` with `start`).
  stop: (() => void) | null;
  // Bumped per (re)load of the saved transcript, so a stale one is ignored.
  loadAttempt: number;
  // The same for `resync`.
  resyncAttempt: number;
  // The next `done` reads the saved transcript again: what's on screen may
  // lack some of the turn, and the host has written all of it by then.
  resyncOnDone: boolean;
  // Resolves once its `thread://{id}/...` listeners are registered.
  listening: Promise<void>;
  markListening: () => void;
  // The stream's updates to `entries`, applied together once per frame (see
  // `frameBatch.ts`) — one store update per frame, not one per chunk.
  batch: FrameBatcher<EntriesUpdate>;
}

export type ThreadStreams = ReturnType<typeof createThreadStreams>;

export function createThreadStreams(
  host: HostApi,
  {
    isRunning,
    onTitle,
    onSubAgentEntries,
    prefetched,
    keepsLateHistory = false,
  }: ThreadStreamsOptions,
) {
  const streams = new Map<string, ThreadStream>();
  // The sub-agents whose events a stream is following.
  const followedSubAgents = new Set<string>();
  // Per id rather than per stream, so a subscriber outlives a stream being
  // dropped and made again.
  const subscribers = new Map<string, Set<() => void>>();

  function notify(id: string) {
    for (const listener of subscribers.get(id) ?? []) listener();
  }

  function patch(stream: ThreadStream, changes: Partial<ThreadStreamState>) {
    if (streams.get(stream.id) !== stream) return;
    stream.state = { ...stream.state, ...changes };
    notify(stream.id);
  }

  function create(id: string, newThread: boolean): ThreadStream {
    // The transcript the app already read while switching here, if any, so
    // the first paint already shows it (dropped once it's started).
    const ahead = newThread ? undefined : prefetched?.peek(id);
    let markListening = () => {};
    const listening = new Promise<void>((resolve) => {
      markListening = resolve;
    });
    const stream: ThreadStream = {
      id,
      state: newThread
        ? NEW_THREAD_STATE
        : {
            ...EMPTY_STATE,
            ...(ahead ? fromHistory(ahead) : {}),
            historyLoaded: ahead !== undefined,
          },
      refs: 0,
      newThread,
      stop: null,
      loadAttempt: 0,
      resyncAttempt: 0,
      resyncOnDone: false,
      listening,
      markListening,
      batch: createFrameBatcher<EntriesUpdate>((updates) =>
        patch(stream, {
          entries: updates.reduce(
            (acc, update) => update(acc),
            stream.state.entries,
          ),
        }),
      ),
    };
    streams.set(id, stream);
    return stream;
  }

  function streamFor(id: string): ThreadStream {
    return streams.get(id) ?? create(id, false);
  }

  /** For everything outside the stream (an optimistic user message, `/clear`,
   * …): applies the queued stream updates first, so an update made after an
   * event still lands after it. These setters are for an open thread; one
   * that's already closed is left alone, not made again. */
  function setEntries(id: string, update: PanelEntry[] | EntriesUpdate) {
    const stream = streams.get(id);
    if (!stream) return;
    stream.batch.flush();
    const entries =
      typeof update === "function" ? update(stream.state.entries) : update;
    // A cleared transcript (`/clear`) takes its plans with it.
    patch(
      stream,
      entries.length === 0 ? { entries, plans: NO_PLANS } : { entries },
    );
  }

  function loadHistory(stream: ThreadStream) {
    const attempt = ++stream.loadAttempt;
    patch(stream, { historyLoaded: false, historyError: null });
    host.threads
      .loadHistory(stream.id)
      .then((messages) => {
        if (stream.loadAttempt !== attempt) return;
        const loaded = fromHistory(messages);
        if (loaded.entries.length > 0) {
          if (keepsLateHistory) stream.batch.flush();
          // Doesn't clobber a live event that already arrived while this load
          // was in flight.
          if (stream.state.entries.length === 0) {
            setEntries(stream.id, loaded.entries);
          } else if (keepsLateHistory) {
            stream.resyncOnDone = true;
            setEntries(stream.id, (live) => [...loaded.entries, ...live]);
          }
        }
        if (stream.state.plans === NO_PLANS)
          patch(stream, { plans: loaded.plans });
      })
      .catch((e: unknown) => {
        if (stream.loadAttempt === attempt) {
          patch(stream, { historyError: String(e) });
        }
      })
      .finally(() => {
        if (stream.loadAttempt === attempt)
          patch(stream, { historyLoaded: true });
      });
  }

  // Puts the saved transcript in the place of what's on screen, which misses
  // something.
  function resync(stream: ThreadStream) {
    const attempt = ++stream.resyncAttempt;
    host.threads
      .loadHistory(stream.id)
      .then((messages) => {
        if (!stream.stop || stream.resyncAttempt !== attempt) return;
        const saved = fromHistory(messages);
        if (saved.entries.length === 0) return;
        // Newer than a first load still under way, or in place of one that
        // failed.
        if (!stream.state.historyLoaded || stream.state.historyError) {
          stream.loadAttempt++;
          patch(stream, { historyLoaded: true, historyError: null });
        }
        stream.batch.push(() => saved.entries);
        patch(stream, { plans: saved.plans });
      })
      .catch(() => {});
  }

  function startStream(stream: ThreadStream) {
    const id = stream.id;
    let stopped = false;
    const subscriptions: HostSubscription[] = [];
    const followed: string[] = [];
    const set = (changes: Partial<ThreadStreamState>) => {
      if (!stopped) patch(stream, changes);
    };
    // Every event that changes `entries` goes through the batch, in order.
    const update = (fn: EntriesUpdate) => {
      if (!stopped) stream.batch.push(fn);
    };
    stream.stop = () => {
      stopped = true;
      stream.stop = null;
      stream.loadAttempt++;
      for (const s of subscriptions) s.close();
      for (const subThreadId of followed) followedSubAgents.delete(subThreadId);
    };

    if (!stream.newThread) {
      // Read again now, not just at creation: this is the freshest copy.
      const ahead = prefetched?.peek(id);
      if (ahead) {
        // Consumed — a later open must read fresh, not this copy.
        prefetched?.forget(id);
        set({ ...fromHistory(ahead), historyLoaded: true });
      } else {
        loadHistory(stream);
      }
    }

    // Opened while a turn was running: the saved transcript it started from
    // was read before the listeners below were registered, so any chunk
    // emitted in between never reached `entries` (switch away mid-reply, come
    // back, and the reply could stop at its first word). The turn's `done`
    // re-reads the transcript once, when the backend has written all of it.
    stream.resyncOnDone = !stream.newThread && isRunning(id);

    // The usage limit and the context usage, which the host keeps while the
    // thread is closed: seed from it, then follow the live event. A live
    // event that lands before a seed resolves is newer, so the seed yields.
    let usageHeard = false;
    const seed = () => {
      const before = stream.state.rateLimit;
      host.threads
        .getRateLimitResume(id)
        .then((pending) => {
          if (stream.state.rateLimit === before) set({ rateLimit: pending });
        })
        .catch(() => {});
      host.threads
        .getContextUsage(id)
        .then((u) => {
          // `null` means the backend dropped it (cleared/deleted).
          if (!usageHeard && u) set({ usage: threadUsage(u) });
        })
        .catch(() => {});
    };
    seed();

    // Every event goes through `@ai-leash/core/transcript`'s
    // `threadEvents.ts`: its change to `entries` through the batch, in order,
    // and the rest of the state at once. What's left here is what reaches
    // outside this thread's state: the app (a title, a sub-agent's thread)
    // and the host (re-reading the transcript).
    const onEvent = (event: ThreadEvent) => {
      if (stopped) return;
      switch (event.type) {
        case "usage":
          usageHeard = true;
          break;
        // A title the agent itself picked (ACP `session_info_update`).
        case "title":
          if (event.payload !== null) onTitle?.(id, event.payload);
          return;
        case "sub_agent_start":
          followSubAgent(event.payload);
          return;
      }
      if (changesEntries(event.type)) {
        update((prev) => applyEntriesEvent(prev, event, Date.now()));
      }
      const changes = threadStateChanges(stream.state, event, Date.now());
      if (changes) set(changes);
      // Whether a turn is in flight isn't tracked here — the app knows that
      // from the host. `done` only marks when the turn ended (above), and
      // resyncs a transcript that may miss some of it: the host has saved
      // the whole turn by then.
      if (event.type === "done" && stream.resyncOnDone) {
        stream.resyncOnDone = false;
        resync(stream);
      }
    };

    // Reads again all that a lost event could have changed. A turn may still
    // be running, whose last message isn't saved yet: its end reads once more.
    const onMissed = () => {
      if (stopped) return;
      stream.resyncOnDone = true;
      usageHeard = false;
      seed();
      resync(stream);
    };

    const own = host.threads.subscribe(id, { onEvent, onMissed });
    subscriptions.push(own);

    // A `spawn_sub_agent` tool call spawns an isolated sub-agent with its own
    // thread://{subThreadId}/... event stream, one per concurrently spawned
    // sub-agent job (a single `spawn_sub_agent` call can request several).
    // Each is followed from here, into the app's own store.
    function followSubAgent(p: SubAgentStartPayload) {
      const { subThreadId } = p;
      // The prompt, seeded both under the tool call and in the app's store.
      // Also marks the thread as populated, so what shows it doesn't fetch it
      // and clobber the live entries.
      const promptEntry = subAgentPromptEntry(p, Date.now());
      update((prev) => addSubAgentThread(prev, p, [promptEntry]));
      if (!onSubAgentEntries) return;
      onSubAgentEntries(subThreadId, () => [promptEntry]);
      followed.push(subThreadId);
      followedSubAgents.add(subThreadId);
      // Its status (running → done/error) isn't tracked here: the desktop's
      // Sub-agents list is a query (`useSubAgents`) refreshed by the global
      // `sub_agent://lifecycle` event, which can't be missed the way a
      // per-sub-agent listener registered only after this event could.
      //
      // Its stream only feeds the app's store, never this thread's
      // `entries`: the thread's row under the tool call reads it from there,
      // so a sub-agent's chunks don't re-render the parent's whole transcript.
      subscriptions.push(
        host.threads.subscribe(subThreadId, {
          types: SUB_AGENT_EVENT_TYPES,
          onEvent: (event) => {
            if (stopped || !isSubAgentEvent(event)) return;
            onSubAgentEntries(subThreadId, (prev) =>
              applySubAgentEvent(prev, event, Date.now()),
            );
          },
          onMissed: () => {
            host.threads
              .loadHistory(subThreadId)
              .then((messages) => {
                const saved = messagesToEntries(messages);
                if (stopped || saved.length === 0) return;
                onSubAgentEntries(subThreadId, () => saved);
              })
              .catch(() => {});
          },
        }),
      );
    }

    // Only the thread's own listeners — the sub-agents' are added later, from
    // inside `sub_agent_start`.
    void own.ready.then(() => stream.markListening());
  }

  return {
    /** `id`'s current state, for `useSyncExternalStore`. */
    getState: (id: string): ThreadStreamState => streamFor(id).state,

    /** Like `getState`, but null for a thread nothing has opened. */
    peek: (id: string): ThreadStreamState | null =>
      streams.get(id)?.state ?? null,

    subscribe: (id: string, listener: () => void): (() => void) => {
      let set = subscribers.get(id);
      if (!set) {
        set = new Set();
        subscribers.set(id, set);
      }
      const added = set;
      added.add(listener);
      return () => {
        added.delete(listener);
        if (added.size === 0 && subscribers.get(id) === added)
          subscribers.delete(id);
      };
    },

    /** A new thread's first message just gave it `id`: its stream starts from
     * what's on screen, with no history to load. */
    startNew: (id: string) => {
      const existing = streams.get(id);
      if (existing) {
        existing.newThread = true;
        if (!existing.stop) patch(existing, NEW_THREAD_STATE);
        return;
      }
      create(id, true);
    },

    /** Holds `id`'s stream open until the returned release is called; `start`
     * also starts it (its listeners and history load) if it isn't yet. */
    retain: (id: string, { start }: { start: boolean }): (() => void) => {
      const stream = streamFor(id);
      stream.refs++;
      if (start && !stream.stop) startStream(stream);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        stream.refs--;
        // After this commit's effects: a remount holding the same thread (the
        // desktop's per-switch key, StrictMode's double effects) takes it
        // straight back.
        queueMicrotask(() => {
          if (stream.refs > 0 || streams.get(id) !== stream) return;
          stream.stop?.();
          stream.batch.discard();
          streams.delete(id);
          notify(id);
        });
      };
    },

    /** Resolves once `id`'s listeners are registered — awaited by a new
     * thread's first send, made before its thread has even re-rendered with
     * its id. Without it, the first chunks of the reply could be emitted
     * before anything listens for them. */
    whenListening: (id: string): Promise<void> => streamFor(id).listening,

    /** Whether something has `id` open, so its transcript is in memory. */
    has: (id: string): boolean => streams.has(id),

    /** Whether `subThreadId`'s events reach the app: only while the stream of
     * the thread that started it, open at the time, still is. */
    isSubAgentFollowed: (subThreadId: string): boolean =>
      followedSubAgents.has(subThreadId),

    setEntries,

    setError: (id: string, error: string | null) => {
      const stream = streams.get(id);
      if (stream && stream.state.error !== error) patch(stream, { error });
    },

    setUsage: (id: string, usage: ThreadUsage | null) => {
      const stream = streams.get(id);
      if (stream) patch(stream, { usage });
    },

    clearAcpRestoreFailed: (id: string) => {
      const stream = streams.get(id);
      if (stream) patch(stream, { acpRestoreFailed: null });
    },

    /** The transcript's Try again, after its saved copy couldn't be read. */
    reloadHistory: (id: string) => {
      const stream = streams.get(id);
      if (stream?.stop) loadHistory(stream);
    },
  };
}

// A saved transcript's entries and the plans it leaves the thread with.
function fromHistory(
  messages: PersistedMessage[],
): Pick<ThreadStreamState, "entries" | "plans"> {
  return {
    entries: messagesToEntries(messages),
    plans: plansFromMessages(messages),
  };
}
