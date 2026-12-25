// A desktop's transcript (`transcript.ts`) in the shapes the app's reducer and
// views take: saved messages and `ThreadEvent`s, as the desktop's own window
// gets them. What this app doesn't know of a newer desktop's is left out, or
// shown as the nearest thing it does.

import type { QueueItem } from "../host/index.ts";
import type { ThreadEvent } from "../transcript/index.ts";
import type {
  AgentSwitchEvent,
  Attachment,
  ContextUsagePayload,
  PersistedMessage,
  PersistedToolCall,
  PlanEvent,
  PlanItem,
  RateLimitResume,
  TurnReport,
} from "../types/index.ts";
import type { RemoteQueuedMessage } from "./compose.ts";
import type {
  RemoteAgentSwitch,
  RemoteAttachment,
  RemoteContextUsage,
  RemotePlanChange,
  RemoteRateLimit,
  RemoteToolCall,
  RemoteTurnReport,
  ThreadTopicEvent,
  TranscriptItem,
} from "./transcript.ts";

/** A page of a saved transcript, as the messages it was. */
export function readTranscript(
  items: readonly TranscriptItem[],
): PersistedMessage[] {
  return items.flatMap((item) => {
    const read = readItem(item);
    if (!read) return [];
    return {
      id: item.id,
      content: "",
      toolCalls: null,
      createdAt: item.at,
      durationSeconds: item.turnSeconds ?? null,
      fromThreadId: null,
      attachments: [],
      notice: null,
      turnReport: null,
      ...read,
    };
  });
}

function readItem(
  item: TranscriptItem,
): (Partial<PersistedMessage> & { role: string }) | null {
  switch (item.type) {
    case "user":
      return {
        role: "user",
        content: item.text,
        attachments: readAttachments(item.attachments),
        threads: item.threads,
        fromThreadId: item.fromThreadId ?? null,
        turnReport: item.report ? readReport(item.report) : null,
      };
    case "reply":
      return {
        role: "assistant",
        content: item.text,
        attachments: readAttachments(item.attachments),
      };
    case "thinking":
    case "status":
      return { role: item.type, content: item.text };
    case "tool":
      return {
        role: "assistant",
        toolCalls: [{ ...readCall(item.call), result: item.result ?? null }],
      };
    case "note":
      return {
        role: "event",
        content: item.text,
        fromThreadId: item.fromThreadId ?? null,
      };
    case "plan": {
      const plan = readPlan(item);
      return plan && { role: "plan", content: JSON.stringify(plan) };
    }
    case "turn_start":
      return {
        role: "turn_start",
        turnReport: item.report ? readReport(item.report) : null,
      };
    case "compaction":
      return { role: "compaction", content: item.summary ?? "" };
    case "agent_switch":
      return {
        role: "agent_switch",
        content: JSON.stringify(readSwitch(item)),
      };
    default:
      // A newer desktop's.
      return null;
  }
}

/** The event the desktop's window would have got; null for one that has none
 * there, or that this app doesn't know. */
export function readThreadEvent(event: ThreadTopicEvent): ThreadEvent | null {
  switch (event.type) {
    case "user": {
      const { text: content, fromThreadId: from } = event;
      if (from) return { type: "agent_message", payload: { from, content } };
      const attachments = readAttachments(event.attachments);
      const { threads } = event;
      return {
        type: "user_message",
        payload: { content, attachments, threads },
      };
    }
    case "text":
      return { type: "chunk", payload: event.text };
    case "thinking":
    case "status":
      return { type: event.type, payload: event.text };
    case "message_break":
    case "turn_start":
    case "done":
      return { type: event.type, payload: null };
    case "attachment": {
      const [payload] = readAttachments([event.attachment]);
      return payload ? { type: "attachment", payload } : null;
    }
    case "tool_call": {
      const { callId = null, name, kind = null, locations = [] } = event.call;
      const args = event.call.arguments;
      return {
        type: "tool_call",
        payload: { id: callId, name, arguments: args, kind, locations },
      };
    }
    case "tool_update": {
      const { type: _, callId: id, ...changes } = event;
      return { type: "tool_call_update", payload: { id, ...changes } };
    }
    case "tool_output": {
      const { callId: id, output } = event;
      return { type: "tool_output", payload: { id, output } };
    }
    case "tool_result": {
      const { callId: id = null, result } = event;
      return { type: "tool_result", payload: { id, result } };
    }
    case "sub_agent_start": {
      const { threadId: subThreadId, description, prompt } = event;
      const { callId = null, model = "", effort = null } = event;
      return {
        type: "sub_agent_start",
        payload: { callId, subThreadId, description, prompt, model, effort },
      };
    }
    case "note":
      return {
        type: "board_note",
        payload: {
          from: event.fromThreadId ?? "",
          content: event.text,
          notice: null,
        },
      };
    case "plan": {
      const payload = readPlan(event);
      return payload && { type: "plan", payload };
    }
    case "turn_report":
      return { type: "turn_report", payload: readReport(event.report) };
    case "compaction": {
      const { compactionId = null, summary = null } = event;
      return { type: "compaction", payload: { compactionId, summary } };
    }
    case "agent_switch":
      return { type: "agent_switch", payload: readSwitch(event) };
    case "usage":
      return { type: "usage", payload: readUsage(event.usage) };
    case "rate_limit":
      return { type: "rate_limit", payload: readRateLimit(event.rateLimit) };
    case "error":
      return { type: "error", payload: event.message };
    case "session_lost":
      return {
        type: "acp_session_restore_failed",
        payload: event.message ?? null,
      };
    case "history_hidden":
      return { type: "acp_history_truncated", payload: event.hidden === true };
    default:
      return null;
  }
}

export function readUsage(
  usage: RemoteContextUsage | undefined,
): ContextUsagePayload | null {
  if (!usage) return null;
  const { promptTokens, completionTokens = 0, contextLength } = usage;
  return {
    promptTokens,
    completionTokens,
    ...(contextLength ? { contextLength } : {}),
  };
}

export function readRateLimit(
  limit: RemoteRateLimit | undefined,
): RateLimitResume | null {
  if (!limit) return null;
  const { message, resetsAt, resumes = false } = limit;
  return { message, resetAt: resetsAt * 1000, armed: resumes };
}

function readCall(call: RemoteToolCall): PersistedToolCall {
  const { callId = null, name, kind, locations } = call;
  return {
    id: callId,
    function: { name, arguments: call.arguments },
    ...(kind ? { kind } : {}),
    ...(locations ? { locations } : {}),
  };
}

export function readAttachments(
  files: readonly RemoteAttachment[] = [],
): Attachment[] {
  return files.map(({ id, kind, name, mime, size, width, height }) => ({
    id,
    // Also one of a kind this app doesn't know.
    kind: kind === "image" || kind === "text" ? kind : "binary",
    name,
    mime,
    size,
    originalPath: null,
    storedPath: null,
    storedSize: 0,
    width: width ?? null,
    height: height ?? null,
    downscaled: false,
    truncated: false,
    isRemote: true,
  }));
}

export const readQueue = (
  messages: readonly RemoteQueuedMessage[],
): QueueItem[] =>
  messages.map(({ id, text, attachments, error = null, isCut = false }) => ({
    id,
    text,
    attachments: readAttachments(attachments),
    error,
    isCut,
  }));

const ITEM_STATUSES: readonly PlanItem["status"][] = [
  "pending",
  "in_progress",
  "completed",
  "cancelled",
];

/** Null for a kind of plan this app can't show. */
function readPlan({ planId, plan }: RemotePlanChange): PlanEvent | null {
  if (!plan) return { planId, plan: null };
  if (plan.kind === "items") {
    const entries = plan.items.map(({ text: content, status }) => ({
      content,
      status: ITEM_STATUSES.includes(status) ? status : ("pending" as const),
    }));
    return { planId, plan: { kind: "items", entries } };
  }
  if (plan.kind !== "text") return null;
  const { text, approval } = plan;
  const isKnown =
    approval === "pending" ||
    approval === "approved" ||
    approval === "rejected";
  return {
    planId,
    plan: { kind: "text", text, approval: isKnown ? approval : null },
  };
}

const HANDOFFS: Record<string, AgentSwitchEvent["handoff"]> = {
  seeded: "seeded",
  generating: "generating",
  handed_off: "handedOff",
  failed: "failed",
};

function readSwitch(change: RemoteAgentSwitch): AgentSwitchEvent {
  const { from, to, handoff, note, error } = change;
  const how = handoff && HANDOFFS[handoff];
  return {
    from,
    to,
    ...(how ? { handoff: how } : {}),
    ...(note ? { note } : {}),
    ...(error ? { error } : {}),
  };
}

function readReport(report: RemoteTurnReport): TurnReport {
  const { costs = [], permissionDenials, compactions = 0, model } = report;
  return {
    tokens: {},
    costs,
    compactions,
    ...(permissionDenials === undefined ? {} : { permissionDenials }),
    ...(model
      ? { model: { ...model, auto: model.auto ?? false, pickedIds: [] } }
      : {}),
  };
}
