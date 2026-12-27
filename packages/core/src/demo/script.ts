// What happens in a scene's threads, as its script says it, and what a host
// would tell of that (`ThreadEvent`): the demo is its own host. A script is
// written by hand, so it names nothing by its item: text goes on where the
// last left off, and a call is known by its `callId`.

import type { AgentSwitch } from "../transcript/panelEntry.ts";
import type { ItemOf } from "../transcript/threadEntries.ts";
import {
  applyThreadEvents,
  type ThreadState,
} from "../transcript/threadState.ts";
import type {
  Attachment,
  ContextUsage,
  Plan,
  RateLimit,
  ThreadEvent,
  ThreadInfo,
  ThreadItem,
  ToolCall,
  TurnReport,
} from "../types/generated/host.ts";

interface ScriptPayloads {
  // The agent's words, a piece at a time.
  thinking: string;
  chunk: string;
  // What it says next is another message.
  message_break: null;
  status: string;
  attachment: Attachment;
  tool_call: ToolCall & { callId: string };
  // What a call turned out to be, once it had started.
  tool_call_update: { callId: string } & Partial<ToolCall>;
  // All it has said so far.
  tool_output: { callId: string; output: string };
  tool_result: { callId: string; result: string };
  // A call started a sub-agent, whose thread the script goes on with under its
  // `threadId`.
  sub_agent_start: {
    callId: string;
    threadId: string;
    description: string;
    prompt: string;
    model: string;
  };
  // Without a plan, it's gone.
  plan: { planId: string; plan?: Plan };
  compaction: { summary?: string };
  // The latest again, with how the handoff is going, or another.
  agent_switch: AgentSwitch;
  usage: ContextUsage;
  // These start a turn: a message the app sent for the user, one from another
  // thread, or the agent by itself.
  user_message: string;
  agent_message: { fromThreadId: string; text: string };
  turn_start: null;
  // These end it, after what it added up to.
  turn_report: TurnReport;
  done: null;
  error: string;
  // Null: it's over.
  rate_limit: RateLimit | null;
  // From another thread, without starting a turn.
  note: { fromThreadId: string; text: string };
  // The agent named the thread.
  title: string;
}

export type ScriptEventType = keyof ScriptPayloads;

// `{ type: "chunk", payload: "Hello" }`.
export type ScriptEvent = {
  [Type in ScriptEventType]: { type: Type; payload: ScriptPayloads[Type] };
}[ScriptEventType];

type Entry = ThreadItem extends infer Item
  ? Item extends ThreadItem
    ? Omit<Item, "id" | "at">
    : never
  : never;

function isOpener(
  item: ThreadItem | undefined,
): item is ItemOf<"user"> | ItemOf<"turn_start"> {
  return item?.type === "user" || item?.type === "turn_start";
}

const change = (item: ThreadItem): ThreadEvent => ({ type: "item", item });

// `now` in ms, as the script's times.
function added(
  { items }: ThreadState,
  entry: Entry,
  now: number,
  part = 0,
): ThreadEvent {
  // Every other one, so an agent switch can go before the last.
  const messageId = (items.at(-1)?.id.messageId ?? 0) + 2;
  const id = { messageId, part };
  return change({ id, at: now / 1000, ...entry } as ThreadItem);
}

const informed = (
  { info }: ThreadState,
  changes: Partial<ThreadInfo>,
): ThreadEvent => ({ type: "info", info: { ...info, ...changes } });

const turnStarted = (
  state: ThreadState,
  opener: Entry,
  now: number,
): ThreadEvent[] => [
  added(state, opener, now),
  informed(state, { runningSince: now / 1000, errors: undefined }),
];

/** What a host would tell of `event`, at `now` (ms). */
export function scriptEvents(
  state: ThreadState,
  event: ScriptEvent,
  now: number,
): ThreadEvent[] {
  const { items } = state;
  const at = now / 1000;
  const last = items.at(-1);
  const add = (entry: Entry, part?: number) => added(state, entry, now, part);
  const inform = (changes: Partial<ThreadInfo>) => informed(state, changes);
  const startTurn = (opener: Entry) => turnStarted(state, opener, now);
  const write = (type: "reply" | "thinking", text: string): ThreadEvent =>
    last?.type === type
      ? { type: "text", itemId: last.id, at: last.text.length, text }
      : add({ type, text });
  const endTurn = (changes: Partial<ThreadInfo>): ThreadEvent[] => {
    const opener = items.findLast(isOpener);
    const told = inform({ runningSince: undefined, ...changes });
    if (!opener) return [told];
    const turnSeconds = Math.round(at - opener.at);
    return [change({ ...opener, turnSeconds }), told];
  };
  const changeCall = (
    callId: string,
    changed: (item: ItemOf<"tool">) => ThreadEvent,
  ): ThreadEvent[] => {
    const call = items.findLast(
      (item) => item.type === "tool" && item.call.callId === callId,
    );
    return call?.type === "tool" ? [changed(call)] : [];
  };

  switch (event.type) {
    case "thinking":
      return [write("thinking", event.payload)];
    case "chunk":
      return [write("reply", event.payload)];
    case "message_break":
      // Shows nothing until something is written to it.
      return [add({ type: "reply", text: "" })];
    case "status":
      return [add({ type: "status", text: event.payload })];
    case "attachment": {
      const file = event.payload;
      if (last?.type !== "reply") {
        return [add({ type: "reply", text: "", attachments: [file] })];
      }
      const attachments = [...(last.attachments ?? []), file];
      return [change({ ...last, attachments })];
    }
    case "tool_call":
      return [add({ type: "tool", call: event.payload }, 1)];
    case "tool_call_update": {
      const { callId, ...changes } = event.payload;
      return changeCall(callId, (item) =>
        change({ ...item, call: { ...item.call, ...changes } }),
      );
    }
    case "tool_output": {
      const { callId, output } = event.payload;
      return changeCall(callId, ({ id: itemId }) => ({
        type: "output",
        itemId,
        output,
      }));
    }
    case "tool_result": {
      const { callId, result } = event.payload;
      return changeCall(callId, ({ output: _, ...item }) =>
        change({ ...item, result }),
      );
    }
    case "sub_agent_start": {
      const { callId, threadId, description } = event.payload;
      return changeCall(callId, (item) => {
        const subAgents = [
          ...(item.subAgents ?? []),
          { threadId, description },
        ];
        return change({ ...item, subAgents });
      });
    }
    case "plan": {
      const { planId, plan } = event.payload;
      const entry = {
        type: "plan",
        planId,
        ...(plan ? { plan } : {}),
      } as const;
      const turn = items.slice(items.findLastIndex(isOpener) + 1);
      const same = turn.find(
        (item) => item.type === "plan" && item.planId === planId,
      );
      return [
        same ? change({ id: same.id, at: same.at, ...entry }) : add(entry),
      ];
    }
    case "compaction":
      return [add({ type: "compaction", ...event.payload })];
    case "agent_switch": {
      const known = items.findLastIndex((item) => item.type === "agent_switch");
      const since = items.slice(known + 1).filter(isOpener);
      const entry = { type: "agent_switch", ...event.payload } as const;
      if (known >= 0 && since.length <= 1) {
        const { id, at } = items[known];
        return [change({ id, at, ...entry })];
      }
      if (!isOpener(last)) return [add(entry)];
      // The message the user sent the new agent comes after it.
      const id = { messageId: last.id.messageId - 1, part: 0 };
      return [change({ id, at, ...entry })];
    }
    case "usage":
      return [inform({ usage: event.payload })];
    case "user_message":
      return startTurn({ type: "user", text: event.payload });
    case "agent_message":
      return startTurn({ type: "user", ...event.payload });
    case "turn_start":
      return startTurn({ type: "turn_start" });
    case "turn_report": {
      const opener = items.findLast(isOpener);
      return opener ? [change({ ...opener, report: event.payload })] : [];
    }
    case "done":
      return endTurn({ lastTurn: { id: now, outcome: "done", endedAt: at } });
    case "error":
      return endTurn({
        lastTurn: { id: now, outcome: "failed", endedAt: at },
        errors: [{ id: now, message: event.payload }],
      });
    case "rate_limit":
      return [inform({ rateLimit: event.payload ?? undefined })];
    case "note":
      return [add({ type: "note", ...event.payload })];
    case "title":
      return [];
  }
}

// The script is its own source, so it can't miss any of it.
const after = (state: ThreadState, events: ThreadEvent[]): ThreadState =>
  applyThreadEvents(state, events) ?? state;

// `state` once `event` has happened, at `now` (ms).
export const play = (
  state: ThreadState,
  event: ScriptEvent,
  now: number,
): ThreadState => after(state, scriptEvents(state, event, now));

export type SentItem = Omit<ItemOf<"user">, "type" | "id" | "at">;

/** What a host would tell of a message the user sent, which starts a turn. */
export const messageEvents = (
  state: ThreadState,
  message: SentItem,
  now: number,
): ThreadEvent[] => turnStarted(state, { type: "user", ...message }, now);

// `state` once the user has sent a message.
export const playMessage = (
  state: ThreadState,
  message: SentItem,
  now: number,
): ThreadState => after(state, messageEvents(state, message, now));
