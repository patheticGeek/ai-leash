import { randomUUID } from "node:crypto";
import {
  type EngineHistory,
  type HistoryBoundary,
  type HistoryEntry,
  historyToolName,
} from "@ai-leash/acp-core";
import type { JsonValue } from "@microsoft/copilot-sdk";

/**
 * Experimental: Copilot's history as fork boundaries, forking at one, and
 * seeding a new session with vendor-neutral history. A prototype for the
 * portable-history design (`docs/research/portable-history-prototype.md`),
 * behind our extension namespace. Nothing here runs a tool or a model:
 *
 * - boundaries come from `rpc.sessions.readPersistedEvents`, the SDK's
 *   cold reader (no resume, so nothing is appended to the session);
 * - a fork is `rpc.sessions.fork`, which copies the journal up to (and
 *   excluding) `toEventId` (verified in `copilot-history.md` §2);
 * - a seed is `rpc.history.importConversation`, which takes exactly four
 *   event types and executes nothing (`copilot-history.md` §5).
 */

/** Cursor ids are ours: `cp:` + the journal id of a `user.message` event. */
const PREFIX = "cp:";

export function cursorFor(eventId: string): string {
  return `${PREFIX}${eventId}`;
}

export function eventIdOf(cursorId: string): string {
  if (!cursorId.startsWith(PREFIX) || cursorId.length === PREFIX.length)
    throw new Error(`Not a Copilot history cursor: ${cursorId}`);
  return cursorId.slice(PREFIX.length);
}

interface JournalEvent {
  id: string;
  type: string;
  data?: unknown;
}

export interface HistoryClient {
  rpc: {
    sessions: {
      readPersistedEvents(p: {
        sessionId: string;
        cursor?: string;
      }): Promise<{ events: JournalEvent[]; cursor: string; hasMore: boolean }>;
      fork(p: {
        sessionId: string;
        toEventId?: string;
      }): Promise<{ sessionId: string }>;
    };
  };
}

/** Every persisted event of a session, oldest first, without resuming it. */
async function journal(
  client: HistoryClient,
  sessionId: string,
): Promise<JournalEvent[]> {
  const out: JournalEvent[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await client.rpc.sessions.readPersistedEvents({
      sessionId,
      ...(cursor ? { cursor } : {}),
    });
    out.push(...page.events);
    if (!page.hasMore || page.cursor === cursor) return out;
    cursor = page.cursor;
  }
}

/**
 * One boundary before each user turn. Forking there keeps every earlier
 * turn and drops that one and everything after it.
 */
export function boundariesOf(
  events: readonly JournalEvent[],
): HistoryBoundary[] {
  return events
    .filter((e) => e.type === "user.message")
    .map((e) => {
      const d = (e.data ?? {}) as { content?: unknown; messageId?: unknown };
      const text = typeof d.content === "string" ? d.content : "";
      return {
        cursorId: cursorFor(e.id),
        ...(typeof d.messageId === "string" ? { messageId: d.messageId } : {}),
        excerpt: excerpt(text),
      };
    });
}

function excerpt(text: string): string {
  const line = text.trim().split("\n")[0] ?? "";
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
}

export function copilotHistory(
  client: () => Promise<HistoryClient>,
): EngineHistory {
  return {
    async boundaries(sessionId) {
      return boundariesOf(await journal(await client(), sessionId));
    },
    async fork(sessionId, cursorId) {
      const c = await client();
      const r = await c.rpc.sessions.fork({
        sessionId,
        ...(cursorId ? { toEventId: eventIdOf(cursorId) } : {}),
      });
      return { sessionId: r.sessionId };
    },
  };
}

/** `importConversation`'s four accepted event types (probed). */
export type ImportEvent =
  | { type: "user.message"; data: { content: string } }
  | {
      type: "assistant.message";
      data: {
        messageId: string;
        content: string;
        toolRequests?: {
          name: string;
          toolCallId: string;
          arguments?: JsonValue;
        }[];
      };
    }
  | {
      type: "tool.execution_start";
      data: { toolCallId: string; toolName: string; arguments?: JsonValue };
    }
  | {
      type: "tool.execution_complete";
      data:
        | { toolCallId: string; success: true; result: { content: string } }
        | { toolCallId: string; success: false; error: { message: string } };
    };

/**
 * Our history entries as Copilot import events. A tool call becomes the
 * assistant message's request plus a start and a complete: the model sees
 * that it ran and what it returned, and nothing runs again. Reasoning,
 * system text and non-blob attachments have no import shape (probed), so
 * entries don't carry them.
 */
export function toImportEvents(
  entries: readonly HistoryEntry[],
): ImportEvent[] {
  const out: ImportEvent[] = [];
  for (const e of entries) {
    if (e.role === "user") {
      out.push({ type: "user.message", data: { content: e.text } });
      continue;
    }
    const calls = e.toolCalls ?? [];
    out.push({
      type: "assistant.message",
      data: {
        messageId: randomUUID(),
        content: e.text,
        ...(calls.length
          ? {
              toolRequests: calls.map((c) => ({
                name: historyToolName(c.name),
                toolCallId: c.id,
                ...(c.arguments !== undefined
                  ? { arguments: c.arguments as JsonValue }
                  : {}),
              })),
            }
          : {}),
      },
    });
    for (const c of calls) {
      out.push({
        type: "tool.execution_start",
        data: {
          toolCallId: c.id,
          toolName: historyToolName(c.name),
          ...(c.arguments !== undefined
            ? { arguments: c.arguments as JsonValue }
            : {}),
        },
      });
      out.push({
        type: "tool.execution_complete",
        data: c.result.success
          ? {
              toolCallId: c.id,
              success: true,
              result: { content: c.result.text },
            }
          : {
              toolCallId: c.id,
              success: false,
              error: { message: c.result.text },
            },
      });
    }
  }
  return out;
}
