// The saved transcript of a thread whose turn is running, with the events that
// came while it was read. The host saved it at some moment in between, so the
// first of those events are in it already, and the last aren't. Nothing says
// where one ends and the other begins: it's found by what the transcript ends
// with. Close enough until the turn's end, when all of it is read again.

import type { PanelEntry } from "./panelEntry.ts";
import { applyEntriesEvent, type ThreadEvent } from "./threadEvents.ts";

/** An event, and when it came. */
export interface HeardEvent {
  event: ThreadEvent;
  at: number;
}

export function replayEvents(
  saved: PanelEntry[],
  heard: readonly HeardEvent[],
): PanelEntry[] {
  let entries = saved;
  for (const { event, at } of missingEvents(saved, joinText(heard))) {
    entries = applyEntriesEvent(entries, event, at);
  }
  return entries;
}

/** A run of chunks as one. */
function joinText(heard: readonly HeardEvent[]): HeardEvent[] {
  const joined: HeardEvent[] = [];
  for (const { event, at } of heard) {
    const last = joined[joined.length - 1];
    if (
      last &&
      (event.type === "chunk" || event.type === "thinking") &&
      last.event.type === event.type
    ) {
      const payload = `${last.event.payload}${event.payload}`;
      last.event = { type: event.type, payload };
    } else {
      joined.push({ event, at });
    }
  }
  return joined;
}

/** From the last one `saved` has: the rest, and what's left of a text it has
 * the beginning of. */
function missingEvents(
  saved: readonly PanelEntry[],
  heard: HeardEvent[],
): HeardEvent[] {
  for (let i = heard.length - 1; i >= 0; i--) {
    const { event, at } = heard[i];
    const after = heard.slice(i + 1);
    if (event.type === "chunk" || event.type === "thinking") {
      const known = overlap(lastText(saved, event.type), event.payload);
      if (known === 0) continue;
      const payload = event.payload.slice(known);
      return payload
        ? [{ event: { type: event.type, payload }, at }, ...after]
        : after;
    }
    if (isIn(saved, event)) return after;
  }
  return heard;
}

/** The text a chunk would be added to, if the transcript ends with one. */
function lastText(
  saved: readonly PanelEntry[],
  type: "chunk" | "thinking",
): string {
  const last = saved[saved.length - 1];
  if (type === "thinking") return last?.kind === "thinking" ? last.content : "";
  return last?.kind === "text" && last.role === "assistant" ? last.content : "";
}

/** How much of the start of `next` `text` ends with. */
function overlap(text: string, next: string): number {
  for (let n = Math.min(text.length, next.length); n > 0; n--) {
    if (text.endsWith(next.slice(0, n))) return n;
  }
  return 0;
}

/** Of the events that leave a mark one can tell from any other's. */
function isIn(saved: readonly PanelEntry[], event: ThreadEvent): boolean {
  switch (event.type) {
    case "tool_call":
      return (
        event.payload.id !== null &&
        saved.some((e) => e.kind === "tool" && e.callId === event.payload.id)
      );
    case "tool_result":
      return saved.some(
        (e) =>
          e.kind === "tool" &&
          e.callId === event.payload.id &&
          e.result !== undefined,
      );
    case "user_message":
    case "agent_message": {
      const { payload } = event;
      const content = typeof payload === "string" ? payload : payload.content;
      const users = saved.flatMap((e) =>
        e.kind === "text" && e.role === "user" ? [e.content] : [],
      );
      return users[users.length - 1] === content;
    }
    default:
      return false;
  }
}
