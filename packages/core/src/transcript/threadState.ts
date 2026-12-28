// An open thread as the host tells of it: the topic `thread`
// (`crates/core/src/thread/live.rs`) kept as its items, which are the same
// whether they're read back or still being written, and what the views show of
// them. The apps follow it with `@ai-leash/client`'s `threadStreams.ts`, and the
// web demo plays scripts through the same functions (`@ai-leash/core/demo`), so
// they can't drift.

import type {
  ItemId,
  ThreadEvent,
  ThreadInfo,
  ThreadItem,
  ThreadPage,
  ThreadSnapshot,
} from "../types/generated/host.ts";
import type { PanelEntry } from "./panelEntry.ts";
import {
  compareItems,
  entryOf,
  type PendingMessage,
  pendingEntry,
} from "./threadEntries.ts";
import { applyPlan, NO_PLANS, type ThreadPlans } from "./threadPlans.ts";

export interface ThreadState {
  // In the order of their ids, and with no gap: what's missing is before them.
  items: readonly ThreadItem[];
  // For the page before the first of them; null when there's none.
  nextCursor: string | null;
  // What was told of items before the first since that page was asked for: it
  // may have been read before that. Null when none is on its way.
  missed: readonly ThreadEvent[] | null;
  // What the user sent and the host hasn't saved yet.
  pending: PendingMessage | null;
  // What the views show: an entry per item that shows something, then what's
  // pending. One that didn't change stays the same object.
  entries: PanelEntry[];
  // The agent's current to-do list and plan-mode proposal, of the whole
  // thread: what the pinned to-do list and the Plan tab show.
  plans: ThreadPlans;
  info: ThreadInfo;
}

export const EMPTY_THREAD_STATE: ThreadState = {
  items: [],
  nextCursor: null,
  missed: null,
  pending: null,
  entries: [],
  plans: NO_PLANS,
  info: {},
};

export function isTurnRunning({ info }: Pick<ThreadState, "info">): boolean {
  return info.runningSince !== undefined;
}

/** Another each time a turn starts, ends or can't be started: whatever was sent
 * before that has come to something. A turn can do all of it at once, as far
 * as this hears. */
export function turnMark({ info }: Pick<ThreadState, "info">): string {
  const error = info.errors?.findLast((e) => !e.isNotice);
  return [info.runningSince, info.lastTurn?.id, error?.id].join();
}

/** A message that went out, and the thread's mark then. */
export interface SentMessage {
  clientId: string;
  mark: string;
}

/** Whether a message that's in the thread still waits for its turn, as when the
 * agent has to start first. A cleared thread has the mark of one that's new,
 * so the message has to be there too. */
export function isWaitingForTurn(
  state: Pick<ThreadState, "info" | "items">,
  sent: SentMessage | null,
): boolean {
  if (!sent || sent.mark !== turnMark(state)) return false;
  return state.items.some(
    (item) => item.type === "user" && item.clientId === sent.clientId,
  );
}

// Made once per item, so the views' rows can tell it's the same.
const entryCache = new WeakMap<ThreadItem, { entry: PanelEntry | null }>();

function cachedEntry(item: ThreadItem): PanelEntry | null {
  const known = entryCache.get(item);
  if (known) return known.entry;
  const entry = entryOf(item);
  entryCache.set(item, { entry });
  return entry;
}

function entriesOf(
  items: readonly ThreadItem[],
  pending: PendingMessage | null,
  isRunning: boolean,
): PanelEntry[] {
  const entries: PanelEntry[] = [];
  for (const item of items) {
    const entry = cachedEntry(item);
    if (entry) entries.push(entry);
  }
  // A thought goes on until something follows it.
  const last = entries.at(-1);
  if (isRunning && last?.kind === "thinking") {
    entries[entries.length - 1] = { ...last, done: false };
  }
  if (pending) entries.push(pendingEntry(pending));
  return entries;
}

// `state` with what `changes` says, and the entries that follow from it.
function changed(
  state: ThreadState,
  changes: Partial<Omit<ThreadState, "entries">>,
): ThreadState {
  const next = { ...state, ...changes };
  const isSame =
    next.items === state.items &&
    next.pending === state.pending &&
    isTurnRunning(next) === isTurnRunning(state);
  if (isSame) return next;
  return {
    ...next,
    entries: entriesOf(next.items, next.pending, isTurnRunning(next)),
  };
}

// What's still pending once `items` are there.
function stillPending(
  pending: PendingMessage | null,
  items: readonly ThreadItem[],
): PendingMessage | null {
  const isSaved = items.some(
    (item) => item.type === "user" && item.clientId === pending?.clientId,
  );
  return isSaved ? null : pending;
}

/** What's kept of a thread, to show it again without its host. */
export type KeptThread = Pick<
  ThreadState,
  "items" | "nextCursor" | "plans" | "info"
>;

export function keptThread(state: ThreadState): KeptThread {
  const { items, nextCursor, plans } = state;
  // Nobody can say how long a turn that was running then has gone on.
  const { runningSince: _, ...info } = state.info;
  return { items, nextCursor, plans, info };
}

export function restoredThread(
  state: ThreadState,
  kept: KeptThread,
): ThreadState {
  const pending = stillPending(state.pending, kept.items);
  return changed(state, { ...kept, missed: null, pending });
}

// The thread as the host just told it is, in full. The older pages loaded so
// far stay, unless there's a gap between them and this.
export function openedThread(
  state: ThreadState,
  snapshot: ThreadSnapshot,
): ThreadState {
  const { info, plans = [] } = snapshot;
  let { items } = snapshot;
  let nextCursor = snapshot.nextCursor ?? null;
  const first = items[0]?.id;
  const last = state.items.at(-1)?.id;
  if (nextCursor !== null && first && last && compareItems(last, first) >= 0) {
    const older = state.items.filter(({ id }) => compareItems(id, first) < 0);
    if (older.length > 0) {
      items = [...older, ...items];
      nextCursor = state.nextCursor;
    }
  }
  return changed(state, {
    items,
    nextCursor,
    // A page that's on its way may have what's gone since.
    missed: null,
    pending: stillPending(state.pending, items),
    plans: [...plans, ...snapshot.items].reduce(applyPlan, NO_PLANS),
    info,
  });
}

// Where `id` is in `items`, or, as the negative of that minus one, where it
// goes. From the end, where it nearly always is.
function placeOf(items: readonly ThreadItem[], id: ItemId): number {
  for (let i = items.length - 1; i >= 0; i--) {
    const order = compareItems(items[i].id, id);
    if (order === 0) return i;
    if (order < 0) return -(i + 1) - 1;
  }
  return -1;
}

// What happened since, in order. Null: some of it is missing, and the thread
// has to be told in full again.
export function applyThreadEvents(
  state: ThreadState,
  events: readonly ThreadEvent[],
): ThreadState | null {
  const items = [...state.items];
  let { missed, plans, info } = state;
  let isChanged = false;
  const put = (at: number, item: ThreadItem) => {
    items[at] = item;
    isChanged = true;
  };
  for (const event of events) {
    if (event.type === "info") {
      info = event.info;
      continue;
    }
    if (event.type === "item") {
      const { item } = event;
      plans = applyPlan(plans, item);
      const at = placeOf(items, item.id);
      if (at >= 0) {
        put(at, item);
      } else if (at < -1 || state.nextCursor === null) {
        items.splice(-at - 1, 0, item);
        isChanged = true;
      } else if (missed) {
        // It's from before what's loaded, and comes with its page.
        missed = [...missed, event];
      }
      continue;
    }
    if (event.type !== "text" && event.type !== "output") continue;
    const at = placeOf(items, event.itemId);
    if (at === -1 && state.nextCursor !== null) {
      if (missed) missed = [...missed, event];
      continue;
    }
    const item = items[at];
    if (!item) return null;
    if (event.type === "output") {
      if (item.type === "tool" && item.result === undefined) {
        put(at, { ...item, output: event.output });
      }
      continue;
    }
    if (item.type !== "reply" && item.type !== "thinking") continue;
    // A cut one has no more to show.
    if (item.isCut) continue;
    const { length } = item.text;
    if (event.at > length) return null;
    // What was told of the item since may have it already.
    if (event.at + event.text.length <= length) continue;
    put(at, { ...item, text: item.text.slice(0, event.at) + event.text });
  }
  return changed(state, {
    missed,
    plans,
    info,
    ...(isChanged
      ? { items, pending: stillPending(state.pending, items) }
      : {}),
  });
}

// The page at `nextCursor` is asked for: from here on `withOlderItems` can have
// it.
export const askingOlderItems = (state: ThreadState): ThreadState => ({
  ...state,
  missed: [],
});

// With the page that was asked for, which ends where the items so far begin.
// The same as before if the thread was told in full since: the page may have
// what's gone, and has to be asked for anew. Null as for `applyThreadEvents`.
export function withOlderItems(
  state: ThreadState,
  page: ThreadPage,
): ThreadState | null {
  if (!state.missed) return state;
  const { plans } = state;
  const older = changed(state, {
    items: [...page.items, ...state.items],
    nextCursor: page.nextCursor ?? null,
    missed: null,
  });
  const next = applyThreadEvents(older, state.missed);
  // The plans are the latest already.
  return next && { ...next, plans };
}

// Shows what the user just sent, or no longer does.
export function withPending(
  state: ThreadState,
  pending: PendingMessage | null,
): ThreadState {
  return changed(state, { pending });
}
