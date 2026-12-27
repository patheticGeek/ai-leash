// A saved thread as a demo scenario: the desktop app's "Export as demo
// scenario" (debug mode) reads all of a thread's items and turns them back into
// the events and user actions that made them, with times.
//
// They keep only when each message was written (`at`, in whole seconds), not
// when each chunk or tool call arrived, so the times are made up from those by
// one rule:
//
// - Each message gets a slot: the time since the message before it
//   (messages written in the same second share it evenly), at least
//   `MIN_SLOT_MS` and at most `MAX_SLOT_MS`, so a long wait or a slow tool
//   doesn't stall the demo.
// - A message's events are spread evenly across its slot, ending at its
//   end: a reply streams in pieces of a few words, then its tool calls, whose
//   results come first in the next slot.
// - A user's message is typed instead (`DEFAULT_CPS` characters a second,
//   faster for a long one so it takes at most `MAX_TYPING_MS`), then sent.
//
// What isn't saved isn't replayed: live tool output, usage, the system
// prompt, and a sub-agent's own thread (only the call that started it).

import type { ItemOf } from "../transcript/threadEntries.ts";
import type { ThreadItem, TurnReport } from "../types/generated/host.ts";
import {
  DEFAULT_CPS,
  type DemoScenario,
  type DemoStep,
  type DemoThreadMeta,
  SCENARIO_VERSION,
  typingMs,
  type UserAction,
} from "./scenario.ts";
import type { ScriptEvent } from "./script.ts";

export const MIN_SLOT_MS = 400;
export const MAX_SLOT_MS = 4000;
export const MAX_TYPING_MS = 4000;
// The pause before a user starts typing, and between typing and sending.
const USER_PAUSE_MS = 300;
// A reply streams in at most this many pieces.
const MAX_PIECES = 40;

// `text` in pieces of a few words, whitespace kept, for streaming.
export function streamPieces(text: string): string[] {
  const words = text.match(/\s*\S+\s*/g) ?? (text ? [text] : []);
  const size = Math.max(3, Math.ceil(words.length / MAX_PIECES));
  const pieces: string[] = [];
  for (let i = 0; i < words.length; i += size) {
    pieces.push(words.slice(i, i + size).join(""));
  }
  return pieces;
}

// The items of each message, in order.
function messagesOf(items: readonly ThreadItem[]): ThreadItem[][] {
  const messages: ThreadItem[][] = [];
  for (const item of items) {
    const last = messages.at(-1);
    if (last?.[0].id.messageId === item.id.messageId) last.push(item);
    else messages.push([item]);
  }
  return messages;
}

// When each message was written, in ms: messages written in the same
// second spread evenly across it.
function writtenAt(messages: ThreadItem[][]): number[] {
  const seconds = messages.map(([{ at }]) => at);
  const out: number[] = [];
  let i = 0;
  while (i < seconds.length) {
    let j = i;
    while (j < seconds.length && seconds[j] === seconds[i]) j++;
    for (let k = i; k < j; k++) {
      out.push(seconds[i] * 1000 + ((k - i) * 1000) / (j - i));
    }
    i = j;
  }
  return out;
}

export interface RecordOptions {
  // The scenario's title; the thread's own by default.
  title?: string;
  // The scene's id.
  sceneId?: string;
}

// `items` (all of a thread's) as a one-scene scenario about `thread`.
export function scenarioFromThread(
  items: readonly ThreadItem[],
  thread: DemoThreadMeta,
  options: RecordOptions = {},
): DemoScenario {
  const messages = messagesOf(items);
  const written = writtenAt(messages);
  const steps: DemoStep[] = [];
  let cursor = 0;
  // The last item, to know when the next needs a `message_break` to stay a
  // message of its own.
  let last: ThreadItem | undefined;
  // The results of the calls so far.
  let results: ScriptEvent[] = [];
  let isTurnOpen = false;
  let report: TurnReport | undefined;

  // `events` spread evenly over the `slot` ms after the cursor.
  const spread = (slot: number, events: ScriptEvent[]) => {
    events.forEach((event, k) => {
      const at = Math.round(cursor + (slot * (k + 1)) / events.length);
      steps.push({ at, kind: "event", event });
    });
    cursor += slot;
  };
  const takeResults = () => {
    const taken = results;
    results = [];
    return taken;
  };
  const endTurn = (): ScriptEvent[] => {
    const events = takeResults();
    if (isTurnOpen) {
      if (report) events.push({ type: "turn_report", payload: report });
      events.push({ type: "done", payload: null });
    }
    isTurnOpen = false;
    report = undefined;
    return events;
  };
  const close = () => {
    const closing = endTurn();
    if (closing.length > 0) spread(MIN_SLOT_MS, closing);
  };
  const sendMessage = ({ text, attachments }: ItemOf<"user">) => {
    close();
    const cps = Math.max(
      DEFAULT_CPS,
      Math.ceil((text.length * 1000) / MAX_TYPING_MS),
    );
    const typing: UserAction = { type: "type", text, cps };
    steps.push({
      at: Math.round(cursor + USER_PAUSE_MS),
      kind: "user",
      action: typing,
    });
    cursor += USER_PAUSE_MS + typingMs(typing) + USER_PAUSE_MS;
    steps.push({
      at: Math.round(cursor),
      kind: "user",
      action: { type: "send", ...(attachments ? { attachments } : {}) },
    });
  };
  const write = (
    { type }: ThreadItem,
    event: "thinking" | "chunk",
    text: string,
  ): ScriptEvent[] => [
    ...(last?.type === type
      ? [{ type: "message_break", payload: null } as const]
      : []),
    ...streamPieces(text).map((payload) => ({ type: event, payload })),
  ];
  // What made `item`, a user's own message aside.
  const eventsOf = (item: ThreadItem): ScriptEvent[] => {
    switch (item.type) {
      case "user": {
        const { fromThreadId = "", text } = item;
        return [
          ...endTurn(),
          { type: "agent_message", payload: { fromThreadId, text } },
        ];
      }
      case "turn_start":
        return [...endTurn(), { type: "turn_start", payload: null }];
      case "thinking":
        return write(item, "thinking", item.text);
      case "reply":
        return [
          ...write(item, "chunk", item.text),
          ...(item.attachments ?? []).map((payload) => ({
            type: "attachment" as const,
            payload,
          })),
        ];
      case "tool": {
        const { messageId, part } = item.id;
        const callId = item.call.callId ?? `call-${messageId}-${part}`;
        if (item.result !== undefined) {
          const { result } = item;
          results.push({ type: "tool_result", payload: { callId, result } });
        }
        return [{ type: "tool_call", payload: { ...item.call, callId } }];
      }
      case "status":
        return [{ type: "status", payload: item.text }];
      case "note": {
        const { fromThreadId = "", text } = item;
        return [{ type: "note", payload: { fromThreadId, text } }];
      }
      case "plan": {
        const { planId, plan } = item;
        return [{ type: "plan", payload: { planId, ...(plan && { plan }) } }];
      }
      case "compaction": {
        const { summary } = item;
        return [
          { type: "compaction", payload: { ...(summary && { summary }) } },
        ];
      }
      case "agent_switch": {
        const { type: _, id, at, isCut, ...payload } = item;
        return [{ type: "agent_switch", payload }];
      }
      default:
        return [];
    }
  };

  messages.forEach((message, i) => {
    const gap = i === 0 ? MIN_SLOT_MS : written[i] - written[i - 1];
    const slot = Math.min(MAX_SLOT_MS, Math.max(MIN_SLOT_MS, gap));
    const [first] = message;
    if (first.type === "user" && !first.fromThreadId) {
      sendMessage(first);
      last = first;
    } else {
      const events = takeResults();
      for (const item of message) {
        events.push(...eventsOf(item));
        last = item;
      }
      if (events.length > 0) spread(slot, events);
    }
    if (first.type === "user" || first.type === "turn_start") {
      isTurnOpen = true;
      report = first.report;
    }
  });
  close();

  return {
    version: SCENARIO_VERSION,
    title: options.title ?? thread.title,
    scenes: [
      {
        id: options.sceneId ?? "thread",
        title: thread.title,
        thread,
        steps,
      },
    ],
  };
}
