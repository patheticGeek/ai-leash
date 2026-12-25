// A thread's live state as the backend's `thread://{id}/<type>` events drive
// it (see `docs/features/threads.md`): the transcript's entries, its
// plans, and the rest the panel shows (usage, the error banner, …). The
// apps' streams (`@ai-leash/client`'s `threadStreams.ts`) listen to the events
// and apply them here; the web demo replays recorded ones through the same functions
// (`@ai-leash/core/demo`), so the two can't drift.
//
// Two halves, because the streams apply them at different moments:
// `applyEntriesEvent` changes the entries (batched there, once per frame)
// and `threadStateChanges` everything else (applied at once).
// `applyThreadEvent` is both, for a caller that doesn't batch.

import { pickedMentionsIn, pickedThreadsIn } from "../text/mentions.ts";
import type {
  AgentSwitchEvent,
  CompactionEvent,
  ContextUsage,
  PlanEvent,
  RateLimitResume,
  ToolCallEvent,
  ToolCallUpdateEvent,
  ToolOutputEvent,
  ToolResultEvent,
  TurnReport,
} from "../types/generated/threadEvents.ts";
import type { Attachment, FollowNotice } from "../types/threads.ts";
import type { PanelEntry } from "./panelEntry.ts";
import {
  appendAgentSwitch,
  appendAttachment,
  appendChunk,
  appendCompaction,
  appendStatus,
  appendThinking,
  appendToolCall,
  appendTurnStart,
  applyPlan,
  applyToolOutput,
  applyToolResult,
  attachTurnReport,
  breakMessage,
  type Entry,
  type TextEntry,
  updateToolCall,
} from "./threadEntries.ts";
import { applyPlanEvent, NO_PLANS, type ThreadPlans } from "./threadPlans.ts";

// `thread://{id}/sub_agent_start`: a `spawn_sub_agent` call started a
// sub-agent, with its own `thread://{subThreadId}/…` stream.
export interface SubAgentStartPayload {
  callId: string | null;
  subThreadId: string;
  description: string;
  prompt: string;
  model: string;
  // Its effort level.
  effort: string | null;
}

// Each `thread://{id}/<type>` event's payload, by `<type>`.
export interface ThreadEventPayloads {
  system_prompt: string | null;
  thinking: string;
  chunk: string;
  // The agent started a new message (a new ACP `messageId`) or sent a
  // status line mid-tool-call (`acp/mapping.rs`).
  message_break: null;
  status: string;
  compaction: CompactionEvent;
  agent_switch: AgentSwitchEvent;
  turn_start: null;
  attachment: Attachment;
  tool_call: ToolCallEvent;
  tool_result: ToolResultEvent;
  tool_call_update: ToolCallUpdateEvent;
  tool_output: ToolOutputEvent;
  plan: PlanEvent;
  usage: ContextUsage | null;
  turn_report: TurnReport;
  done: null;
  error: string;
  rate_limit: RateLimitResume | null;
  // A prompt the backend sent on the user's behalf: the rate-limit
  // auto-resume (just its text) or a queued message (with its files). Every
  // message the user sends, on the phone, with the threads it mentions.
  user_message:
    | string
    | { content: string; attachments: Attachment[]; threads?: string[] };
  // Another thread's message to this one (`board::messaging`).
  agent_message: { from: string; content: string };
  // A note another thread left without starting a turn here.
  board_note: { from: string; content: string; notice: FollowNotice | null };
  // Null: it no longer is (`compose.new_session` from a phone).
  acp_session_restore_failed: string | null;
  acp_history_truncated: boolean;
  // A title the agent itself picked; the app keeps titles, not this state.
  title: string | null;
  agent_mode: string;
  sub_agent_start: SubAgentStartPayload;
}

export type ThreadEventType = keyof ThreadEventPayloads;

// One `thread://{id}/<type>` event: `{ type: "chunk", payload: "Hello" }`.
export type ThreadEvent = {
  [K in ThreadEventType]: { type: K; payload: ThreadEventPayloads[K] };
}[ThreadEventType];

export type ThreadEventOf<K extends ThreadEventType> = Extract<
  ThreadEvent,
  { type: K }
>;

// Every type, in the order the desktop registers its listeners.
export const THREAD_EVENT_TYPES: readonly ThreadEventType[] = [
  "system_prompt",
  "thinking",
  "chunk",
  "message_break",
  "status",
  "compaction",
  "agent_switch",
  "turn_start",
  "attachment",
  "tool_call",
  "tool_result",
  "tool_call_update",
  "tool_output",
  "plan",
  "usage",
  "turn_report",
  "done",
  "error",
  "rate_limit",
  "user_message",
  "agent_message",
  "board_note",
  "acp_session_restore_failed",
  "acp_history_truncated",
  "title",
  "agent_mode",
  "sub_agent_start",
];

// The events that change a thread's entries (`applyEntriesEvent`).
const ENTRY_EVENT_TYPES = new Set<ThreadEventType>([
  "thinking",
  "chunk",
  "message_break",
  "status",
  "compaction",
  "agent_switch",
  "turn_start",
  "attachment",
  "tool_call",
  "tool_result",
  "tool_call_update",
  "tool_output",
  "plan",
  "turn_report",
  "user_message",
  "agent_message",
  "board_note",
  "sub_agent_start",
]);

export function changesEntries(type: ThreadEventType): boolean {
  return ENTRY_EVENT_TYPES.has(type);
}

// The events a sub-agent's own stream is followed for: its transcript, no
// more (its parent's panel shows it under the `spawn_sub_agent` call).
export const SUB_AGENT_EVENT_TYPES = [
  "thinking",
  "chunk",
  "tool_call",
  "tool_result",
  "tool_call_update",
  "tool_output",
  "plan",
  "status",
  "compaction",
  "message_break",
  // What its parent sent it to continue it (`message_sub_agent`).
  "user_message",
] as const satisfies readonly ThreadEventType[];

export type SubAgentEventType = (typeof SUB_AGENT_EVENT_TYPES)[number];
export type SubAgentEvent = ThreadEventOf<SubAgentEventType>;

export function isSubAgentEvent(event: ThreadEvent): event is SubAgentEvent {
  return (SUB_AGENT_EVENT_TYPES as readonly ThreadEventType[]).includes(
    event.type,
  );
}

// Context usage as the panel shows it.
export interface ThreadUsage {
  prompt: number;
  completion: number;
  contextLength?: number;
}

export function threadUsage(u: ContextUsage | null): ThreadUsage | null {
  return u
    ? {
        prompt: u.promptTokens,
        completion: u.completionTokens,
        contextLength: u.contextLength,
      }
    : null;
}

export interface ThreadState {
  entries: PanelEntry[];
  // The agent's current to-do list and plan-mode proposal (`threadPlans.ts`):
  // what the pinned to-do list and the Plan tab show.
  plans: ThreadPlans;
  usage: ThreadUsage | null;
  systemPrompt: string | null;
  // The error banner: a turn's `error` event, or whatever the app reports
  // (a failed send, `/clear`, …).
  error: string | null;
  // Set when an ACP agent couldn't resume its previous session (its own
  // session store expired or was cleared): the panel offers "start new".
  acpRestoreFailed: string | null;
  // The connected ACP agent can't pick up this thread's prior history.
  acpHistoryTruncated: boolean;
  rateLimit: RateLimitResume | null;
  // The mode the agent last switched itself to, a new object per event so
  // the same mode twice still counts.
  agentMode: { mode: string } | null;
  // When the latest turn ended (`done`/`error`).
  turnEndedAt: number | null;
}

export const EMPTY_THREAD_STATE: ThreadState = {
  entries: [],
  plans: NO_PLANS,
  usage: null,
  systemPrompt: null,
  error: null,
  acpRestoreFailed: null,
  acpHistoryTruncated: false,
  rateLimit: null,
  agentMode: null,
  turnEndedAt: null,
};

// A message the user sent, as the transcript shows it: what the composer
// adds the moment it's sent, and a `user_message` the backend sent for them.
export function userEntry(
  content: string,
  time: number,
  attachments: Attachment[] = [],
): TextEntry {
  return {
    kind: "text",
    role: "user",
    content,
    time,
    mentions: pickedMentionsIn(content),
    threads: pickedThreadsIn(content),
    ...(attachments.length > 0 ? { attachments } : {}),
  };
}

// A sub-agent's first entry: its prompt. The backend saves it as the
// sub-agent's first user message before it streams anything but never
// emits it, so the live thread seeds it to match a reload from disk.
export function subAgentPromptEntry(
  payload: SubAgentStartPayload,
  time: number,
): Entry {
  return { kind: "text", role: "user", content: payload.prompt, time };
}

// Nests a sub-agent's thread (`firstEntries`: its prompt) under the
// `spawn_sub_agent` call that started it.
export function addSubAgentThread(
  prev: PanelEntry[],
  payload: SubAgentStartPayload,
  firstEntries: Entry[],
): PanelEntry[] {
  const callId = String(payload.callId);
  const { subThreadId, description } = payload;
  return prev.map((entry) =>
    entry.kind === "tool" &&
    entry.callId === callId &&
    // Idempotent: a raced duplicate event mustn't nest this sub-agent's
    // thread twice under the tool call.
    !entry.subAgents?.some((t) => t.subThreadId === subThreadId)
      ? {
          ...entry,
          subAgents: [
            ...(entry.subAgents ?? []),
            { subThreadId, description, entries: firstEntries },
          ],
        }
      : entry,
  );
}

// The `threadEntries.ts` reducers only know the shared `Entry` union, not a
// tool entry's `subAgents`, but they copy entries they change with a spread,
// so the field survives: the casts below are safe on that basis.
function reduceEntries(
  prev: Entry[],
  event: ThreadEvent,
  now: number,
): Entry[] {
  switch (event.type) {
    case "thinking":
      return appendThinking(prev, event.payload);
    case "chunk":
      return appendChunk(prev, event.payload, now);
    case "message_break":
      return breakMessage(prev);
    case "status":
      return appendStatus(prev, event.payload);
    case "compaction":
      return appendCompaction(prev, event.payload, now);
    case "agent_switch":
      return appendAgentSwitch(prev, event.payload, now);
    case "turn_start":
      return appendTurnStart(prev, now);
    case "attachment":
      return appendAttachment(prev, event.payload, now);
    case "tool_call":
      return appendToolCall(prev, event.payload);
    case "tool_result":
      return applyToolResult(prev, event.payload);
    case "tool_call_update":
      return updateToolCall(prev, event.payload);
    case "tool_output":
      return applyToolOutput(prev, event.payload);
    case "plan":
      return applyPlan(prev, event.payload);
    case "turn_report":
      return attachTurnReport(prev, event.payload);
    case "user_message": {
      const p = event.payload;
      if (typeof p === "string") return [...prev, userEntry(p, now)];
      const entry = userEntry(p.content, now, p.attachments);
      return [...prev, p.threads ? { ...entry, threads: p.threads } : entry];
    }
    case "agent_message":
      return [
        ...prev,
        {
          kind: "text",
          role: "user",
          content: event.payload.content,
          time: now,
          from: event.payload.from,
        },
      ];
    case "board_note": {
      const p = event.payload;
      return [
        ...prev,
        {
          kind: "note",
          from: p.from,
          content: p.content,
          time: now,
          ...(p.notice ? { notice: p.notice } : {}),
        },
      ];
    }
    default:
      return prev;
  }
}

// What `event` does to a thread's entries (`prev` itself when nothing:
// see `changesEntries`). `now` stamps the entries it adds.
export function applyEntriesEvent(
  prev: PanelEntry[],
  event: ThreadEvent,
  now: number,
): PanelEntry[] {
  if (event.type === "sub_agent_start") {
    return addSubAgentThread(prev, event.payload, [
      subAgentPromptEntry(event.payload, now),
    ]);
  }
  return reduceEntries(prev as Entry[], event, now) as PanelEntry[];
}

// What one of a sub-agent's own events does to its transcript.
export function applySubAgentEvent(
  prev: Entry[],
  event: SubAgentEvent,
  now: number,
): Entry[] {
  return reduceEntries(prev, event, now);
}

// What `event` changes in a thread's state besides its entries, or null
// when nothing. `now` is when a turn that ends here ended.
export function threadStateChanges(
  state: ThreadState,
  event: ThreadEvent,
  now: number,
): Partial<ThreadState> | null {
  switch (event.type) {
    case "system_prompt":
      return { systemPrompt: event.payload };
    case "plan":
      return { plans: applyPlanEvent(state.plans, event.payload) };
    case "usage":
      return { usage: threadUsage(event.payload) };
    case "done":
      return { turnEndedAt: now };
    case "error":
      return { error: event.payload, turnEndedAt: now };
    case "rate_limit":
      return { rateLimit: event.payload };
    case "acp_session_restore_failed":
      return { acpRestoreFailed: event.payload };
    case "acp_history_truncated":
      return { acpHistoryTruncated: event.payload };
    case "agent_mode":
      return { agentMode: { mode: event.payload } };
    default:
      return null;
  }
}

// `event` applied to the whole thread state: its entries and the rest.
export function applyThreadEvent<S extends ThreadState>(
  state: S,
  event: ThreadEvent,
  now: number,
): S {
  const changes = threadStateChanges(state, event, now);
  const entries = changesEntries(event.type)
    ? applyEntriesEvent(state.entries, event, now)
    : state.entries;
  if (!changes && entries === state.entries) return state;
  return { ...state, ...changes, entries };
}
