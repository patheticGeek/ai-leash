import type { PanelEntry } from "@ai-leash/core/transcript";
import { useCallback, useEffect, useRef, useState } from "react";

// Once a turn finishes, its elapsed time is frozen here (keyed by the
// finished assistant reply's own index in `entries`, or for a turn with no
// reply by the index of the message that opened it) so the reply's footer,
// or the turn's "Worked for" row, can keep showing "Worked for <time>"
// instead of reverting to a plain timestamp.
//
// `startedAtMs` is anchored to `useGenerating` (a cache entry that outlives
// the component) rather than component-local state, so switching away from
// a thread and back — a full remount, since `App.tsx` keys `ThreadView`
// on `activeThreadId` — doesn't reset the clock. The per-second tick itself
// lives in `WorkingForIndicator`, so a turn in flight doesn't re-render the
// whole panel every second. Duration *persistence* (`api.setMessageDuration`)
// lives in the always-mounted `useGeneratingListener` (`generatingQuery.ts`),
// so it still happens for a turn that finishes while a different
// thread is open.
export function useTurnDurations(
  entries: PanelEntry[],
  sending: boolean,
  startedAtMs: number | null,
  // When the turn actually ended, if known (`ThreadStreamState.turnEndedAt`,
  // a sub-agent's `endedAt`): a thread paused while hidden only sees `sending`
  // go false once it's shown again, which may be long after.
  endedAtMs: number | null = null,
  // When the most recent turn started, kept after it ended
  // (`GeneratingState.lastStartedAtMs`): times a turn whose start this hook
  // never saw, because it started and ended between two renders.
  lastStartedAtMs: number | null = null,
): Record<number, number> {
  const [turnDurations, setTurnDurations] = useState<Record<number, number>>(
    {},
  );
  // Mirrors the last non-null `startedAtMs` — the query entry itself flips to
  // `null` the same render `active` goes false, one render before `sending`
  // is observed false, so the freeze effect needs this ref to still see the
  // real start time by the time it runs.
  const startedAtMsRef = useRef<number | null>(null);
  useEffect(() => {
    if (startedAtMs != null) startedAtMsRef.current = startedAtMs;
  }, [startedAtMs]);
  // A ref because the freeze effect only fires on the `sending` transition
  // and needs whatever `entries` were current *at that moment*, not whatever
  // they were when the effect was last set up.
  const entriesRef = useRef(entries);
  useEffect(() => {
    entriesRef.current = entries;
  }, [entries]);

  // Seeds `turnDurations` from history loaded off disk (see
  // `messagesToEntries`) so a reply's "Worked for <time>" footer survives an
  // app restart instead of falling back to a plain timestamp — only fills in
  // indices not already set, since a turn that just finished live already
  // has its duration in state from the effect below. `entries` is a new
  // array on every streamed chunk but only grows, so this only looks at what
  // came after what it already scanned (from the last one, which a chunk
  // replaces); a different transcript (its first entry changed, or it
  // shrank) is scanned from the start.
  const scanned = useRef<{ first: PanelEntry | undefined; count: number }>({
    first: undefined,
    count: 0,
  });
  useEffect(() => {
    const seen = scanned.current;
    const from =
      entries[0] === seen.first && entries.length >= seen.count
        ? Math.max(0, seen.count - 1)
        : 0;
    scanned.current = { first: entries[0], count: entries.length };
    const found: [number, number][] = [];
    for (let i = from; i < entries.length; i++) {
      const e = entries[i];
      // A reply's time, or a reply-less turn's on its opener
      // (`messagesToEntries`).
      if (
        (e.kind === "text" || e.kind === "turn_start") &&
        e.durationSeconds != null
      ) {
        found.push([i, e.durationSeconds]);
      }
    }
    if (found.length === 0) return;
    setTurnDurations((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const [i, seconds] of found) {
        if (next[i] === undefined) {
          next[i] = seconds;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [entries]);

  // The finished turn's time, until the turn's reply is in `entries` and
  // for as long as it can still move: entries arrive a frame at a time
  // (`threadStreams`' batcher), so when `sending` goes false the turn's last
  // text may not be in `entries` yet, or only an earlier text of the same
  // turn is. `index` is where the time sits so far.
  const frozen = useRef<{ seconds: number; index: number | null } | null>(null);
  // The start the last freeze used, so a later run (its end arriving
  // separately) doesn't time the same turn again.
  const frozenStart = useRef<number | null>(null);
  const wasSending = useRef(false);

  const place = useCallback((list: readonly PanelEntry[]) => {
    const turn = frozen.current;
    if (!turn) return;
    const index = turnTimeIndex(list);
    if (index === null) {
      // Before the reply shows up that's just a wait; after it, a user
      // message or a new turn came, so this turn's time stays where it is.
      if (turn.index !== null) frozen.current = null;
      return;
    }
    if (index === turn.index) return;
    const from = turn.index;
    turn.index = index;
    setTurnDurations((prev) => {
      const next = { ...prev, [index]: turn.seconds };
      if (from !== null) delete next[from];
      return next;
    });
  }, []);

  useEffect(() => {
    place(entries);
  }, [entries, place]);

  useEffect(() => {
    const ended = wasSending.current && !sending;
    wasSending.current = sending;
    if (sending) {
      frozen.current = null;
      return;
    }
    // A turn this hook never saw running is timed from the generating
    // state's last start. Without having seen `sending` go false, a turn
    // only counts as over once its end is known and comes after its start:
    // a turn that just started has the previous turn's end, or none.
    const startedAt = startedAtMsRef.current ?? lastStartedAtMs;
    if (startedAt === null || startedAt === frozenStart.current) return;
    const knownEnd = endedAtMs !== null && endedAtMs >= startedAt;
    if (!ended && !knownEnd) return;
    const end = knownEnd ? endedAtMs : Date.now();
    frozen.current = {
      seconds: Math.max(0, Math.round((end - startedAt) / 1000)),
      index: null,
    };
    frozenStart.current = startedAt;
    startedAtMsRef.current = null;
    place(entriesRef.current);
  }, [sending, endedAtMs, lastStartedAtMs, place]);

  return turnDurations;
}

// Where the current turn's time goes: its assistant reply (the last
// assistant text entry), or, while it has none, the message that opened it
// (a user message or a turn the agent started on its own, `turn_start`), so
// a turn that ends without a reply keeps its time too. Null when that
// opener is the last entry: a new turn started and has nothing yet.
export function turnTimeIndex(list: readonly PanelEntry[]): number | null {
  for (let i = list.length - 1; i >= 0; i--) {
    const e = list[i];
    if (e.kind === "text" && e.role === "assistant") return i;
    if ((e.kind === "text" && e.role === "user") || e.kind === "turn_start")
      return i < list.length - 1 ? i : null;
  }
  return null;
}
