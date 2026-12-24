import {
  addSubAgentThread,
  applyEntriesEvent,
  applySubAgentEvent,
  changesEntries,
  EMPTY_THREAD_STATE,
  type EntriesUpdate,
  messagesToEntries,
  NO_PLANS,
  type PanelEntry,
  plansFromMessages,
  SUB_AGENT_EVENT_TYPES,
  type SubAgentEvent,
  type SubAgentStartPayload,
  subAgentPromptEntry,
  THREAD_EVENT_TYPES,
  type ThreadEvent,
  type ThreadState,
  type ThreadUsage,
  threadStateChanges,
  threadUsage,
} from "@ai-leash/core/transcript";
import type { PersistedMessage, RateLimitResume } from "@ai-leash/core/types";
import { listen } from "@tauri-apps/api/event";
import { qk } from "../../data/keys";
import {
  forgetPrefetchedThreadHistory,
  getPrefetchedThreadHistory,
  setLiveStreamCheck,
} from "../../data/threadHistory";
import { createFrameBatcher, type FrameBatcher } from "../../lib/frameBatch";
import type { GeneratingState } from "../../lib/generatingQuery";
import { queryClient } from "../../lib/queryClient";
import { api } from "../../lib/tauriApi";
import { useAppStore } from "../../store";

// Each open thread's live state — its transcript and everything else the
// `thread://{threadId}/...` event stream drives (see
// `docs/features/threads.md`) — kept here, outside React, rather than in
// `ThreadView`. That's what lets a thread tab in the background be paused
// (`pauseWhenHidden` in `tabKinds.ts`): React's `<Activity mode="hidden">`
// tears down a hidden tab's effects, but these listeners aren't effects, so
// the reply keeps landing here and the thread shows all of it when it's shown
// again. While hidden it doesn't re-render at all: its store subscription is
// an effect too.
//
// A stream lives while something holds it (`retainThreadStream`): the
// `ThreadView` reading it, which also starts it, and the tab's keeper
// (`ThreadStreamKeeper`), which sits outside the tab's `<Activity>` and so
// keeps holding it while the tab is hidden. When the last one lets go — the
// tab closes, or the primary thread switches thread — its listeners go
// and its state is dropped; opening it again reloads it from disk.

export type ContextUsage = ThreadUsage;

// A pending usage limit (`thread://{id}/rate_limit`), whichever agent hit
// it. The backend records it from the prompt's error and owns the
// auto-resume timer, so it survives tab switches and app restarts.
export type RateLimitState = RateLimitResume;

// What the `thread://{id}/...` events drive (`ThreadState`, applied by
// `@ai-leash/core/transcript`'s `threadEvents.ts`, which documents each
// field), plus whether the saved transcript has loaded. `error` also takes
// whatever `ThreadView` reports (a failed send, `/clear`, …), kept here so
// one that arrives while the thread is hidden is still there when it's shown;
// `acpRestoreFailed` is cleared by `ThreadView.tsx` right before it retries
// the connection (see `Backend::warm`); `useThread` adopts `agentMode` as
// this thread's pick; `useTurnDurations` freezes a reply's "Worked for" at
// `turnEndedAt`, not at whenever a thread that was hidden when it ended gets
// shown again.
export interface ThreadStreamState extends ThreadState {
  // Until this is true an empty `entries` means "not loaded yet", not "no
  // messages" — `ThreadTranscript` holds off on its empty state until then.
  historyLoaded: boolean;
  // Why the saved transcript couldn't be read, if it couldn't; the
  // transcript shows it with a Try again (`reloadThreadHistory`).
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

interface ThreadStream {
  id: string;
  state: ThreadStreamState;
  refs: number;
  // Began as a new thread: there's no history to load, then or after its
  // first message gave it an id (that message is already in `entries`).
  newThread: boolean;
  // Its listeners and loads, once started (`retainThreadStream` with `start`).
  stop: (() => void) | null;
  // Bumped per (re)load of the saved transcript, so a stale one is ignored.
  loadAttempt: number;
  // Resolves once its `thread://{id}/...` listeners are registered.
  listening: Promise<void>;
  markListening: () => void;
  // The stream's updates to `entries`, applied together once per frame (see
  // `lib/frameBatch.ts`) — one store update per frame, not one per chunk.
  batch: FrameBatcher<EntriesUpdate>;
}

const streams = new Map<string, ThreadStream>();
// The sub-agents whose events a stream is following into the store.
const followedSubAgents = new Set<string>();

/** Whether `subThreadId`'s events reach the store: only while the stream of
 * the thread that started it, open at the time, still is. */
export function isSubAgentFollowed(subThreadId: string): boolean {
  return followedSubAgents.has(subThreadId);
}

setLiveStreamCheck((id) => streams.has(id));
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
  // The transcript `openThread` already fetched while switching here,
  // if any, so the first paint already shows it (dropped once it's started).
  const prefetched = newThread ? undefined : getPrefetchedThreadHistory(id);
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
          ...(prefetched ? fromHistory(prefetched) : {}),
          historyLoaded: prefetched !== undefined,
        },
    refs: 0,
    newThread,
    stop: null,
    loadAttempt: 0,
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

// A saved transcript's entries and the plans it leaves the thread with.
function fromHistory(
  messages: PersistedMessage[],
): Pick<ThreadStreamState, "entries" | "plans"> {
  return {
    entries: messagesToEntries(messages),
    plans: plansFromMessages(messages),
  };
}

function streamFor(id: string): ThreadStream {
  return streams.get(id) ?? create(id, false);
}

/** `id`'s current state, for `useSyncExternalStore`. */
export function threadStreamState(id: string): ThreadStreamState {
  return streamFor(id).state;
}

/** Like `threadStreamState`, but null for a thread nothing has opened. */
export function peekThreadStream(id: string): ThreadStreamState | null {
  return streams.get(id)?.state ?? null;
}

export function subscribeThreadStream(id: string, listener: () => void) {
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

/** A new thread's first message just gave it `id`: its stream starts from
 * what's on screen, with no history to load. */
export function startNewThreadStream(id: string) {
  const existing = streams.get(id);
  if (existing) {
    existing.newThread = true;
    if (!existing.stop) patch(existing, NEW_THREAD_STATE);
    return;
  }
  create(id, true);
}

/** Holds `id`'s stream open until the returned release is called; `start`
 * also starts it (its listeners and history load) if it isn't yet. */
export function retainThreadStream(
  id: string,
  { start }: { start: boolean },
): () => void {
  const stream = streamFor(id);
  stream.refs++;
  if (start && !stream.stop) startStream(stream);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    stream.refs--;
    // After this commit's effects: a remount holding the same thread (the
    // primary thread's per-switch key, StrictMode's double effects) takes it
    // straight back.
    queueMicrotask(() => {
      if (stream.refs > 0 || streams.get(id) !== stream) return;
      stream.stop?.();
      stream.batch.discard();
      streams.delete(id);
      notify(id);
    });
  };
}

/** Resolves once `id`'s listeners are registered — awaited by a new
 * thread's first send, made before its thread has even re-rendered with its
 * id. Without it, the first chunks of the reply could be emitted before
 * anything listens for them. */
export function whenThreadStreamListening(id: string): Promise<void> {
  return streamFor(id).listening;
}

/** For everything outside the stream (`ThreadView`'s optimistic user
 * message, `/clear`, …): applies the queued stream updates first, so an
 * update made after an event still lands after it. These setters are for an
 * open thread; one that's already closed is left alone, not made again. */
export function setThreadStreamEntries(
  id: string,
  update: PanelEntry[] | EntriesUpdate,
) {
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

export function setThreadStreamError(id: string, error: string | null) {
  const stream = streams.get(id);
  if (stream && stream.state.error !== error) patch(stream, { error });
}

export function setThreadStreamUsage(id: string, usage: ContextUsage | null) {
  const stream = streams.get(id);
  if (stream) patch(stream, { usage });
}

export function clearAcpRestoreFailed(id: string) {
  const stream = streams.get(id);
  if (stream) patch(stream, { acpRestoreFailed: null });
}

/** The transcript's Try again, after its saved copy couldn't be read. */
export function reloadThreadHistory(id: string) {
  const stream = streams.get(id);
  if (stream?.stop) loadHistory(stream);
}

function loadHistory(stream: ThreadStream) {
  const attempt = ++stream.loadAttempt;
  patch(stream, { historyLoaded: false, historyError: null });
  api
    .loadThreadHistory(stream.id)
    .then((messages) => {
      if (stream.loadAttempt !== attempt) return;
      const loaded = fromHistory(messages);
      // Doesn't clobber a live event that already arrived while this load
      // was in flight.
      if (loaded.entries.length > 0 && stream.state.entries.length === 0) {
        setThreadStreamEntries(stream.id, loaded.entries);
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

function startStream(stream: ThreadStream) {
  const id = stream.id;
  let stopped = false;
  const unlistens: Promise<() => void>[] = [];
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
    stream.loadAttempt++;
    for (const u of unlistens) u.then((f) => f());
    for (const subThreadId of followed) followedSubAgents.delete(subThreadId);
  };

  if (!stream.newThread) {
    // Read again now, not just at creation: this is the freshest copy.
    const prefetched = getPrefetchedThreadHistory(id);
    if (prefetched) {
      // Consumed — a later open must read fresh, not this copy.
      forgetPrefetchedThreadHistory(id);
      set({ ...fromHistory(prefetched), historyLoaded: true });
    } else {
      loadHistory(stream);
    }
  }

  // Opened while a turn was running: the saved transcript it started from
  // was read before the listeners below were registered, so any chunk
  // emitted in between never reached `entries` (switch away mid-reply, come
  // back, and the reply could stop at its first word). The turn's `done`
  // re-reads the transcript once, when the backend has written all of it.
  let resyncOnDone =
    !stream.newThread &&
    (queryClient.getQueryData<GeneratingState>(qk.generating(id))?.active ??
      false);

  api
    .getRateLimitResume(id)
    .then((pending) => {
      if (!stream.state.rateLimit) set({ rateLimit: pending });
    })
    .catch(() => {});

  // Context usage: Rust keeps each thread's latest figure for the
  // app's lifetime (`thread::usage`), so seed from it — the thread may have
  // reported usage while it was closed — then follow the live event. `null`
  // means the backend dropped it (cleared/deleted). A live event that lands
  // before the seed resolves is newer, so the seed yields.
  let usageHeard = false;
  api
    .getContextUsage(id)
    .then((u) => {
      if (!usageHeard && u) set({ usage: threadUsage(u) });
    })
    .catch(() => {});

  // Every event goes through `@ai-leash/core/transcript`'s `threadEvents.ts`:
  // its change to `entries` through the batch, in order, and the rest of
  // the state at once. What's left here is what reaches outside this
  // thread's state: the store (a title, a sub-agent's thread) and the
  // backend (re-reading the transcript).
  const handle = (event: ThreadEvent) => {
    if (stopped) return;
    switch (event.type) {
      case "usage":
        usageHeard = true;
        break;
      // A title the agent itself picked (ACP `session_info_update`).
      case "title":
        if (event.payload !== null) {
          useAppStore.getState().setThreadTitle(id, event.payload);
        }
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
    // Whether a turn is in flight isn't tracked here — `ThreadView` derives
    // `sending` from the backend-driven `generating` state. `done` only
    // marks when the turn ended (above), and resyncs a transcript opened
    // mid-turn: the backend has saved the whole turn by then, so the saved
    // copy replaces whatever the live stream missed before it was listened
    // to.
    if (event.type === "done" && resyncOnDone) {
      resyncOnDone = false;
      api
        .loadThreadHistory(id)
        .then((messages) => {
          const saved = fromHistory(messages);
          if (saved.entries.length > 0) {
            update(() => saved.entries);
            set({ plans: saved.plans });
          }
        })
        .catch(() => {});
    }
  };
  for (const type of THREAD_EVENT_TYPES) {
    unlistens.push(
      listen<unknown>(`thread://${id}/${type}`, (e) =>
        handle({ type, payload: e.payload } as ThreadEvent),
      ),
    );
  }

  // A `spawn_sub_agent` tool call spawns an isolated sub-agent with its own
  // thread://{subThreadId}/... event stream, one per concurrently spawned
  // sub-agent job (a single `spawn_sub_agent` call can request several). Each is
  // followed from here, into the store's `subAgentThreads`.
  function followSubAgent(p: SubAgentStartPayload) {
    const { subThreadId } = p;
    const { setSubAgentEntries } = useAppStore.getState();

    // The prompt, seeded both under the tool call and in the store. Also
    // marks the thread as populated, so `SubAgentThreadTab` doesn't fetch
    // from disk and clobber the live entries.
    const promptEntry = subAgentPromptEntry(p, Date.now());
    update((prev) => addSubAgentThread(prev, p, [promptEntry]));
    setSubAgentEntries(subThreadId, () => [promptEntry]);
    followed.push(subThreadId);
    followedSubAgents.add(subThreadId);
    // Its status (running → done/error) isn't tracked here: the Sub-agents
    // list is a query (`useSubAgents`) refreshed by the global
    // `sub_agent://lifecycle` event, which can't be missed the way a
    // per-sub-agent listener registered only after this event could.
    //
    // Its stream only feeds the store's `subAgentThreads` (itself batched
    // per frame — `store/subAgentSlice.ts`), never this thread's
    // `entries`: the thread's row under the tool call (`SubAgentThreads`)
    // reads it from there, so a sub-agent's chunks don't re-render the
    // parent's whole transcript.
    for (const type of SUB_AGENT_EVENT_TYPES) {
      unlistens.push(
        listen<unknown>(`thread://${subThreadId}/${type}`, (ev) => {
          if (stopped) return;
          const event = { type, payload: ev.payload } as SubAgentEvent;
          setSubAgentEntries(subThreadId, (prev) =>
            applySubAgentEvent(prev, event, Date.now()),
          );
        }),
      );
    }
  }

  // Only the top-level listeners above — the per-sub-agent ones are added
  // later, from inside `sub_agent_start`.
  Promise.all(unlistens).then(() => stream.markListening());
}
