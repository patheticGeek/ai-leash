// A saved thread as a demo scenario: the desktop app's "Export as demo
// scenario" (debug mode) reads a thread's persisted messages and turns
// them back into the events and user actions that made them, with times.
//
// The messages keep only when each was written (`createdAt`, in whole
// seconds), not when each chunk or tool call arrived, so the times are
// made up from those by one rule:
//
// - Each message gets a slot: the time since the message before it
//   (messages written in the same second share it evenly), at least
//   `MIN_SLOT_MS` and at most `MAX_SLOT_MS`, so a long wait or a slow tool
//   doesn't stall the demo.
// - A message's events are spread evenly across its slot, ending at its
//   end: a reply streams in pieces of a few words, then its tool calls.
// - A user's message is typed instead (`DEFAULT_CPS` characters a second,
//   faster for a long one so it takes at most `MAX_TYPING_MS`), then sent.
//
// What isn't saved isn't replayed: live tool output, usage, the system
// prompt, and a sub-agent's own thread (only the call that started it).

import { splitMentions } from "../text/mentions.ts";
import type { ThreadEvent } from "../transcript/threadEvents.ts";
import type { PlanEvent } from "../types/generated/threadEvents.ts";
import type { PersistedMessage } from "../types/threads.ts";
import {
  DEFAULT_CPS,
  type DemoScenario,
  type DemoStep,
  type DemoThreadMeta,
  SCENARIO_VERSION,
  typingMs,
  type UserAction,
} from "./scenario.ts";

export const MIN_SLOT_MS = 400;
export const MAX_SLOT_MS = 4000;
export const MAX_TYPING_MS = 4000;
// The pause before a user starts typing, and between typing and sending.
const USER_PAUSE_MS = 300;
// A reply streams in at most this many pieces.
const MAX_PIECES = 40;

// The tool calls a background result is saved as; their turn opens with a
// `turn_start` (as `messagesToEntries` adds for older transcripts).
const BACKGROUND_RESULT_TOOLS = new Set([
  "sub_agent_result",
  "terminal_exited",
]);

function isBackgroundResult(message: PersistedMessage | undefined): boolean {
  return (
    message?.role === "assistant" &&
    (message.toolCalls ?? []).some((c) =>
      BACKGROUND_RESULT_TOOLS.has(c.function.name),
    )
  );
}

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

// When each message was written, in ms: messages written in the same
// second spread evenly across it.
function writtenAt(messages: PersistedMessage[]): number[] {
  const out: number[] = [];
  let i = 0;
  while (i < messages.length) {
    let j = i;
    while (
      j < messages.length &&
      messages[j].createdAt === messages[i].createdAt
    )
      j++;
    for (let k = i; k < j; k++) {
      out.push(messages[i].createdAt * 1000 + ((k - i) * 1000) / (j - i));
    }
    i = j;
  }
  return out;
}

type Emitted =
  | { kind: "event"; event: ThreadEvent }
  | { kind: "user"; action: UserAction };

export interface RecordOptions {
  // The scenario's title; the thread's own by default.
  title?: string;
  // The scene's id.
  sceneId?: string;
}

// `messages` (a thread's, as `load_thread_history` returns them) as
// a one-scene scenario about `thread`.
export function scenarioFromMessages(
  messages: PersistedMessage[],
  thread: DemoThreadMeta,
  options: RecordOptions = {},
): DemoScenario {
  const steps: DemoStep[] = [];
  const written = writtenAt(messages);
  let cursor = 0;
  // The last event that added to the transcript, to know when the next
  // message needs a `message_break` to stay a message of its own.
  let lastEntry: string | null = null;
  // Calls still waiting on their result, oldest first: a `tool` message
  // answers the earliest (as `messagesToEntries` matches them).
  const pending: string[] = [];
  let turnOpen = false;
  let report: PersistedMessage["turnReport"] = null;

  const push = (at: number, item: Emitted) => {
    steps.push(
      item.kind === "event"
        ? { at: Math.round(at), kind: "event", event: item.event }
        : { at: Math.round(at), kind: "user", action: item.action },
    );
    if (item.kind === "event" && item.event.type !== "done") {
      lastEntry = item.event.type;
    }
  };
  // `items` spread evenly over the `slot` ms after the cursor.
  const spread = (slot: number, items: Emitted[]) => {
    items.forEach((item, k) => {
      push(cursor + (slot * (k + 1)) / items.length, item);
    });
    cursor += slot;
  };
  const event = (e: ThreadEvent): Emitted => ({ kind: "event", event: e });
  const endTurn = (): Emitted[] => {
    if (!turnOpen) return [];
    turnOpen = false;
    const out: Emitted[] = [];
    if (report) out.push(event({ type: "turn_report", payload: report }));
    report = null;
    out.push(event({ type: "done", payload: null }));
    return out;
  };

  messages.forEach((message, i) => {
    const gap = i === 0 ? MIN_SLOT_MS : written[i] - written[i - 1];
    const slot = Math.min(MAX_SLOT_MS, Math.max(MIN_SLOT_MS, gap));

    if (message.role === "user" && !message.fromThreadId) {
      const closing = endTurn();
      if (closing.length > 0) spread(MIN_SLOT_MS, closing);
      // What was typed: the stored copy's mention trailer isn't.
      const { text } = splitMentions(message.content);
      const cps = Math.max(
        DEFAULT_CPS,
        Math.ceil((text.length * 1000) / MAX_TYPING_MS),
      );
      const typing: UserAction = { type: "type", text, cps };
      push(cursor + USER_PAUSE_MS, { kind: "user", action: typing });
      cursor += USER_PAUSE_MS + typingMs(typing) + USER_PAUSE_MS;
      push(cursor, {
        kind: "user",
        action: message.attachments?.length
          ? { type: "send", attachments: message.attachments }
          : { type: "send" },
      });
      lastEntry = "user_message";
      turnOpen = true;
      report = message.turnReport;
      return;
    }

    const items: Emitted[] = [];
    switch (message.role) {
      case "user":
        // Another thread's message (`board::messaging`): it starts a turn.
        items.push(...endTurn());
        items.push(
          event({
            type: "agent_message",
            payload: {
              from: message.fromThreadId ?? "",
              content: message.content,
            },
          }),
        );
        turnOpen = true;
        report = message.turnReport;
        break;
      case "event":
        items.push(
          event({
            type: "board_note",
            payload: {
              from: message.fromThreadId ?? "",
              content: message.content,
              notice: message.notice,
            },
          }),
        );
        break;
      case "status":
        items.push(event({ type: "status", payload: message.content }));
        break;
      case "turn_start":
        items.push(...endTurn());
        items.push(event({ type: "turn_start", payload: null }));
        turnOpen = true;
        report = message.turnReport;
        break;
      case "compaction":
        items.push(
          event({
            type: "compaction",
            payload: {
              compactionId: null,
              summary: message.content.trim() ? message.content : null,
            },
          }),
        );
        break;
      case "plan":
        try {
          items.push(
            event({
              type: "plan",
              payload: JSON.parse(message.content) as PlanEvent,
            }),
          );
        } catch {
          // A row that isn't a plan event shows nothing.
        }
        break;
      case "thinking":
        if (!message.content) break;
        if (lastEntry === "thinking") {
          items.push(event({ type: "message_break", payload: null }));
        }
        for (const piece of streamPieces(message.content)) {
          items.push(event({ type: "thinking", payload: piece }));
        }
        break;
      case "assistant": {
        const calls = message.toolCalls ?? [];
        if (
          isBackgroundResult(message) &&
          lastEntry !== "turn_start" &&
          // Results that came in together share one turn: each is a call and
          // its `tool` row.
          !isBackgroundResult(messages[i - 2])
        ) {
          items.push(...endTurn());
          items.push(event({ type: "turn_start", payload: null }));
          turnOpen = true;
        }
        if (message.content || message.attachments?.length) {
          if (lastEntry === "chunk" || lastEntry === "attachment") {
            items.push(event({ type: "message_break", payload: null }));
          }
          for (const piece of streamPieces(message.content)) {
            items.push(event({ type: "chunk", payload: piece }));
          }
          for (const attachment of message.attachments ?? []) {
            items.push(event({ type: "attachment", payload: attachment }));
          }
        }
        calls.forEach((call, k) => {
          const id = call.id ?? `call-${message.id}-${k}`;
          pending.push(id);
          items.push(
            event({
              type: "tool_call",
              payload: {
                id,
                name: call.function.name,
                arguments: call.function.arguments,
                kind: call.kind ?? null,
                locations: call.locations ?? [],
              },
            }),
          );
        });
        break;
      }
      case "tool": {
        const id = pending.shift();
        if (id !== undefined) {
          items.push(
            event({
              type: "tool_result",
              payload: { id, result: message.content },
            }),
          );
        }
        break;
      }
    }
    if (items.length > 0) spread(slot, items);
  });
  const closing = endTurn();
  if (closing.length > 0) spread(MIN_SLOT_MS, closing);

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
