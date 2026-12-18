import { useEffect, useRef, useState } from "react";
import type { PanelEntry } from "../chatStreams";

// Once a turn finishes, its elapsed time is frozen here (keyed by the
// finished assistant reply's own index in `entries`) so the reply's footer
// can keep showing "Worked for <time>" instead of reverting to a plain
// timestamp.
//
// `startedAtMs` is anchored to `useGenerating` (a cache entry that outlives
// the component) rather than component-local state, so switching away from
// a conversation and back — a full remount, since `App.tsx` keys `ChatPanel`
// on `activeSessionId` — doesn't reset the clock. The per-second tick itself
// lives in `WorkingForIndicator`, so a turn in flight doesn't re-render the
// whole panel every second. Duration *persistence* (`api.setMessageDuration`)
// lives in the always-mounted `useGeneratingListener` (`generatingQuery.ts`),
// so it still happens for a turn that finishes while a different
// conversation is open.
export function useTurnDurations(
  entries: PanelEntry[],
  sending: boolean,
  startedAtMs: number | null,
  // When the turn actually ended, if known (`ChatStreamState.turnEndedAt`,
  // a sub-agent's `endedAt`): a chat paused while hidden only sees `sending`
  // go false once it's shown again, which may be long after.
  endedAtMs: number | null = null,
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
      if (
        e.kind === "text" &&
        e.role === "assistant" &&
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

  useEffect(() => {
    if (sending) return;
    const startedAt = startedAtMsRef.current;
    if (!startedAt) return;
    const end =
      endedAtMs !== null && endedAtMs >= startedAt ? endedAtMs : Date.now();
    const seconds = Math.max(0, Math.round((end - startedAt) / 1000));
    const index = lastAssistantReply(entriesRef.current);
    if (index !== null) {
      setTurnDurations((prev) => ({ ...prev, [index]: seconds }));
    }
    startedAtMsRef.current = null;
  }, [sending, endedAtMs]);

  return turnDurations;
}

// The index of the current turn's assistant reply: the last assistant text
// entry, unless a user message comes after it (the turn has no reply yet).
function lastAssistantReply(list: readonly PanelEntry[]): number | null {
  for (let i = list.length - 1; i >= 0; i--) {
    const e = list[i];
    if (e.kind === "text" && e.role === "assistant") return i;
    if (e.kind === "text" && e.role === "user") return null;
  }
  return null;
}
