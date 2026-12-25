import {
  applyThreadEvents,
  askingOlderItems,
  EMPTY_THREAD_STATE,
  openedThread,
  type PendingMessage,
  type ThreadState,
  withOlderItems,
  withPending,
} from "@ai-leash/core/transcript";
import type { ThreadItem } from "@ai-leash/core/types";
import type { ErrorNotice } from "@ai-leash/ui/thread";
import { host } from "../lib/host";
import { subscribeTauriEvent } from "../lib/useTauriEvent";
import { patchThread } from "./threads";

// Each open thread as the host tells of it (the topic `thread`, see
// `docs/features/threads.md`), kept here, outside React, rather than in
// `ThreadView`. That's what lets a thread tab in the background be paused
// (`pauseWhenHidden` in `tabKinds.ts`): React's `<Activity mode="hidden">`
// tears down a hidden tab's effects, but following a thread isn't one, so
// the reply keeps landing here and the thread shows all of it when it's shown
// again. While hidden it doesn't re-render at all: its store subscription is
// an effect too.
//
// A stream lives while something holds it (`retainThreadStream`): the
// `ThreadView` reading it, which also starts it, and the tab's keeper
// (`ThreadStreamKeeper`), which sits outside the tab's `<Activity>` and so
// keeps holding it while the tab is hidden. When the last one lets go — the
// tab closes, or the primary thread switches thread — it stops following and
// its state is dropped; opening the thread again has the host tell it anew.

export interface ThreadStreamState extends ThreadState {
  // Until this is true an empty `entries` means "not told yet", not "no
  // messages": `ThreadTranscript` holds off on its empty state until then.
  isLoaded: boolean;
  // Why the host doesn't tell of the thread, if it doesn't; the transcript
  // shows it with a Try again (`reloadThread`).
  loadError: string | null;
  // The page before what's there (`loadOlderItems`): on its way, or why it
  // didn't come.
  isLoadingOlder: boolean;
  olderError: string | null;
  // What the error banners say: the host's (`info.errors`) but for those that
  // were dismissed, then what `ThreadView` reports itself (a failed send,
  // `/clear`, …), kept here so one that arrives while the thread is hidden is
  // still there when it's shown.
  errors: readonly ErrorNotice[];
  // The host's that were dismissed, by id.
  dismissed: readonly number[];
  ownError: ErrorNotice | null;
  // The mode the agent last changed to by itself, which `useThread` adopts as
  // this thread's pick (a new object each time).
  agentMode: { mode: string } | null;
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
  agentMode: null,
};

// What a thread with no id yet (a still-unsent new thread) reads.
export const NEW_THREAD_STATE: ThreadStreamState = {
  ...EMPTY_STATE,
  isLoaded: true,
};

interface ThreadStream {
  id: string;
  state: ThreadStreamState;
  refs: number;
  // Ends each thing it follows, once it does (`retainThreadStream` with
  // `start`).
  stops: (() => void)[] | null;
  unfollow: (() => void) | null;
}

// How long a thread that's loaded ahead is held for what shows it to take over
// (`loadThreadStream`).
const HOLD_MS = 1000;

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

function create(id: string, state: ThreadStreamState): ThreadStream {
  const stream = { id, state, refs: 0, stops: null, unfollow: null };
  streams.set(id, stream);
  return stream;
}

function streamFor(id: string): ThreadStream {
  return streams.get(id) ?? create(id, EMPTY_STATE);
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

/** A new thread's first message just gave it `id`: there's nothing to wait
 * for before showing it. */
export function startNewThreadStream(id: string) {
  const existing = streams.get(id);
  if (existing) patch(existing, { isLoaded: true });
  else create(id, NEW_THREAD_STATE);
}

/** Holds `id`'s stream open until the returned release is called; `start`
 * also has it follow the thread if it doesn't yet. */
export function retainThreadStream(
  id: string,
  { start }: { start: boolean },
): () => void {
  const stream = streamFor(id);
  stream.refs++;
  if (start && !stream.stops) startStream(stream);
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
      stream.unfollow?.();
      for (const stop of stream.stops ?? []) stop();
      streams.delete(id);
      notify(id);
    });
  };
}

function startStream(stream: ThreadStream) {
  const { id } = stream;
  follow(stream);
  stream.stops = [
    // A title the agent itself picked.
    subscribeTauriEvent<string | null>(`thread://${id}/title`, (title) => {
      if (title !== null) patchThread(id, (row) => ({ ...row, title }));
    }),
    subscribeTauriEvent<string>(`thread://${id}/agent_mode`, (mode) =>
      patch(stream, { agentMode: { mode } }),
    ),
  ];
}

function follow(stream: ThreadStream) {
  stream.unfollow?.();
  stream.unfollow = host.subscribe(
    "thread",
    { threadId: stream.id },
    {
      onState: (snapshot) =>
        patch(stream, {
          ...openedThread(stream.state, snapshot),
          isLoaded: true,
          loadError: null,
        }),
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
}

/** Follows `id`'s thread ahead of its being shown, so that it's there at once.
 * Resolves when it is, or can't be; whoever shows it has a moment from then to
 * hold it. */
export function loadThreadStream(id: string): Promise<void> {
  const release = retainThreadStream(id, { start: true });
  return new Promise((resolve) => {
    const check = () => {
      if (!threadStreamState(id).isLoaded) return;
      unsubscribe();
      setTimeout(release, HOLD_MS);
      resolve();
    };
    const unsubscribe = subscribeThreadStream(id, check);
    check();
  });
}

/** Loads the page before what `id` has so far, if there's one. */
export async function loadOlderItems(id: string): Promise<void> {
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

/** All of a thread, however long. */
export async function wholeThread(id: string): Promise<readonly ThreadItem[]> {
  const release = retainThreadStream(id, { start: true });
  try {
    await loadThreadStream(id);
    for (;;) {
      const { items, nextCursor, loadError, olderError } =
        threadStreamState(id);
      const error = loadError ?? olderError;
      if (error) throw new Error(error);
      if (nextCursor === null) return items;
      await loadOlderItems(id);
    }
  } finally {
    release();
  }
}

/** The transcript's Try again, after the host didn't tell it. */
export function reloadThread(id: string) {
  const stream = streams.get(id);
  if (!stream?.stops) return;
  patch(stream, { isLoaded: false, loadError: null });
  follow(stream);
}

/** Shows what the user just sent until the host has saved it. These are for an
 * open thread; one that's already closed is left alone, not made again. */
export function addPendingMessage(id: string, message: PendingMessage) {
  const stream = streams.get(id);
  if (stream) patch(stream, withPending(stream.state, message));
}

/** Shows an error of the window's own in the thread, in place of its last one;
 * null: that's over. */
export function setThreadStreamError(id: string, error: string | null) {
  const stream = streams.get(id);
  if (!stream || (error === null && !stream.state.ownError)) return;
  patch(stream, { ownError: error === null ? null : ownError(error) });
}

let ownErrors = 0;

/** An error of the window's own, which gets an id here. */
export function ownError(message: string): ErrorNotice {
  ownErrors += 1;
  return { id: `own:${ownErrors}`, message };
}

/** Takes the thread's error `errorId` away, or all it shows. */
export function dismissThreadErrors(id: string, errorId?: string) {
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
}
