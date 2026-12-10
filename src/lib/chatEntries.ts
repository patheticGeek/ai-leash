import { splitMentions } from "./mentions";
import type { Attachment, FollowNotice, PersistedMessage } from "./tauriApi";

export interface TextEntry {
  kind: "text";
  role: "user" | "assistant";
  content: string;
  time: number;
  // Only ever set on assistant entries rehydrated from disk (see
  // `messagesToEntries`) — a turn just-finished live gets its duration from
  // `ChatPanel`'s own timer instead (see `turnDurations` there).
  durationSeconds?: number;
  // A user-role message another conversation sent (a task's chat or the
  // project chat), rather than one the user typed.
  from?: string;
  // Files/folders the message `@`-mentioned (user messages only) — shown as
  // chips under it. See `lib/mentions.ts`.
  mentions?: string[];
  // Files the user attached to it, or images an ACP agent sent in its reply
  // — see `AttachmentChips`.
  attachments?: Attachment[];
  // The agent started another message after this one (a new ACP
  // `messageId`, `chat://{id}/message_break`), so the next chunk doesn't
  // extend it. Live only: on reload each message is its own row anyway.
  isClosed?: boolean;
}

// A note another conversation left without waking this one — a task's
// update the project chat isn't following, say. See `board::messaging`.
export interface NoteEntry {
  kind: "note";
  from: string | null;
  content: string;
  time: number;
  // A follow event about the task chat `from` (started, taken over, handed
  // back), shown as "You started Task 85" rather than as a note.
  notice?: FollowNotice;
}

export interface ThinkingEntry {
  kind: "thinking";
  content: string;
  done: boolean;
}

export interface ToolEntry {
  kind: "tool";
  callId: string;
  name: string;
  args: unknown;
  result?: string;
}

// A status line an ACP agent sent mid-turn ("Info: <path>" while a tool
// call ran) rather than reply text — see `acp/mapping.rs`. Shown as a row
// of the turn's activity, like a tool call.
export interface StatusEntry {
  kind: "status";
  content: string;
}

export type Entry =
  | TextEntry
  | ThinkingEntry
  | ToolEntry
  | NoteEntry
  | StatusEntry;

export interface ToolCallPayload {
  id: string | null;
  name: string;
  arguments: unknown;
}

export interface ToolResultPayload {
  id: string | null;
  result: string;
}

export interface ToolCallArgsPayload {
  id: string | null;
  arguments: unknown;
}

export interface ToolCallTitlePayload {
  id: string | null;
  name: string;
}

export function finishThinking(prev: Entry[]): Entry[] {
  const last = prev[prev.length - 1];
  if (last && last.kind === "thinking" && !last.done) {
    return [...prev.slice(0, -1), { ...last, done: true }];
  }
  return prev;
}

export function appendThinking(prev: Entry[], payload: string): Entry[] {
  const last = prev[prev.length - 1];
  if (last && last.kind === "thinking" && !last.done) {
    return [...prev.slice(0, -1), { ...last, content: last.content + payload }];
  }
  return [...prev, { kind: "thinking", content: payload, done: false }];
}

// The agent started a new message (`chat://{id}/message_break`): the open
// reply or thought is finished, so the next chunk starts its own entry.
export function breakMessage(prev: Entry[]): Entry[] {
  const last = prev[prev.length - 1];
  if (last?.kind === "text" && last.role === "assistant" && !last.isClosed) {
    return [...prev.slice(0, -1), { ...last, isClosed: true }];
  }
  return finishThinking(prev);
}

export function appendStatus(prev: Entry[], payload: string): Entry[] {
  return [...finishThinking(prev), { kind: "status", content: payload }];
}

export function appendChunk(prev: Entry[], payload: string): Entry[] {
  const withFinishedThinking = finishThinking(prev);
  const last = withFinishedThinking[withFinishedThinking.length - 1];
  if (
    last &&
    last.kind === "text" &&
    last.role === "assistant" &&
    !last.isClosed
  ) {
    return [
      ...withFinishedThinking.slice(0, -1),
      { ...last, content: last.content + payload },
    ];
  }
  return [
    ...withFinishedThinking,
    { kind: "text", role: "assistant", content: payload, time: Date.now() },
  ];
}

// An image the agent sent mid-reply (`chat://{id}/attachment`): added to the
// assistant message being streamed, or one started for it.
export function appendAttachment(
  prev: Entry[],
  attachment: Attachment,
): Entry[] {
  const withFinishedThinking = finishThinking(prev);
  const last = withFinishedThinking[withFinishedThinking.length - 1];
  if (
    last &&
    last.kind === "text" &&
    last.role === "assistant" &&
    !last.isClosed
  ) {
    return [
      ...withFinishedThinking.slice(0, -1),
      { ...last, attachments: [...(last.attachments ?? []), attachment] },
    ];
  }
  return [
    ...withFinishedThinking,
    {
      kind: "text",
      role: "assistant",
      content: "",
      time: Date.now(),
      attachments: [attachment],
    },
  ];
}

export function appendToolCall(
  prev: Entry[],
  payload: ToolCallPayload,
): Entry[] {
  return [
    ...finishThinking(prev),
    {
      kind: "tool",
      callId: String(payload.id),
      name: payload.name,
      args: payload.arguments,
    },
  ];
}

export function applyToolResult(
  prev: Entry[],
  payload: ToolResultPayload,
): Entry[] {
  return prev.map((entry) =>
    entry.kind === "tool" && entry.callId === String(payload.id)
      ? { ...entry, result: payload.result }
      : entry,
  );
}

// Patches in a tool call's input after the entry already exists — some ACP
// agents (unlike the initial `ToolCall` notification `appendToolCall` reads)
// only send `rawInput` later via a `ToolCallUpdate`, so the args shown can't
// always be filled in at creation time. See `emit_tool_call_update` in
// `acp/events.rs` for the backend half.
export function updateToolArgs(
  prev: Entry[],
  payload: ToolCallArgsPayload,
): Entry[] {
  return prev.map((entry) =>
    entry.kind === "tool" && entry.callId === String(payload.id)
      ? { ...entry, args: payload.arguments }
      : entry,
  );
}

// A tool call's proper title, sent after the call opened (Claude Code
// opens one as "Preparing file…" and names it once it knows the path).
export function updateToolTitle(
  prev: Entry[],
  payload: ToolCallTitlePayload,
): Entry[] {
  return prev.map((entry) =>
    entry.kind === "tool" && entry.callId === String(payload.id)
      ? { ...entry, name: payload.name }
      : entry,
  );
}

export function isToolError(result: string | undefined): boolean {
  return result?.startsWith("Error:") ?? false;
}

function isPendingTool(e: Entry): e is Extract<Entry, { kind: "tool" }> {
  return e.kind === "tool" && e.result === undefined;
}

// Rebuilds a display `Entry[]` from persisted, whole (non-streamed) messages
// loaded from disk — used once, on mount, to hydrate a conversation's
// history rather than replaying it live event-by-event. Rows come back
// ordered exactly as they were written (see `db::load_messages`'s `ORDER BY
// id`), which for an ACP turn already interleaves "assistant"/"thinking"
// runs with the tool calls between them correctly — each run got its own
// row the moment it was superseded by a different kind, rather than every
// run in a turn sharing one row (see the backend's `TurnSegment`) — so this
// only needs to map each row to an entry in the order it already arrives in,
// not reorder anything itself. `thinking` rows only exist for ACP-backed
// turns; the built-in provider loop never persists them (see
// `emit_line_effects` on the backend), so builtin-loop history simply has
// none to replay. A `tool`-role message doesn't carry which call it answers
// (Ollama's own history shape doesn't need that, since messages are always
// sent back in order) — matched positionally here against the earliest
// still-unfilled `tool` entry, same assumption the backend already relies
// on when replaying history to Ollama.
export function messagesToEntries(messages: PersistedMessage[]): Entry[] {
  const entries: Entry[] = [];
  for (const message of messages) {
    if (message.role === "user") {
      const { text, mentions } = splitMentions(message.content);
      entries.push({
        kind: "text",
        role: "user",
        content: text,
        ...(mentions.length > 0 ? { mentions } : {}),
        ...(message.attachments?.length
          ? { attachments: message.attachments }
          : {}),
        time: message.createdAt * 1000,
        ...(message.fromConversationId
          ? { from: message.fromConversationId }
          : {}),
      });
    } else if (message.role === "event") {
      entries.push({
        kind: "note",
        from: message.fromConversationId,
        content: message.content,
        time: message.createdAt * 1000,
        ...(message.notice ? { notice: message.notice } : {}),
      });
    } else if (message.role === "status") {
      entries.push({ kind: "status", content: message.content });
    } else if (message.role === "thinking") {
      if (message.content) {
        entries.push({
          kind: "thinking",
          content: message.content,
          done: true,
        });
      }
    } else if (message.role === "assistant") {
      if (message.content || message.attachments?.length) {
        entries.push({
          kind: "text",
          role: "assistant",
          content: message.content,
          time: message.createdAt * 1000,
          durationSeconds: message.durationSeconds ?? undefined,
          ...(message.attachments?.length
            ? { attachments: message.attachments }
            : {}),
        });
      }
      for (const call of message.toolCalls ?? []) {
        entries.push({
          kind: "tool",
          callId: String(call.id),
          name: call.function.name,
          args: call.function.arguments,
        });
      }
    } else if (message.role === "tool") {
      const pending = entries.find(isPendingTool);
      if (pending) pending.result = message.content;
    }
  }
  return entries;
}

// Folds a sub-agent's persisted transcript into whatever live events have
// already built for it, treating disk as the source of truth for the part
// it's guaranteed to have: the opening user message (the task's prompt, which
// the backend writes before the sub-agent runs anything and never emits as an
// event). Everything after that comes from live events when there are any, so
// entries the stream already delivered aren't duplicated by their persisted
// copies — matching them up entry-by-entry isn't reliable, since live tool
// entries and persisted rows don't share ids for every path.
export function reconcileWithPersisted(
  live: Entry[],
  persisted: Entry[],
): Entry[] {
  if (live.length === 0) return persisted;
  const opening = persisted[0];
  const liveOpening = live[0];
  const hasOpeningUser =
    liveOpening.kind === "text" && liveOpening.role === "user";
  if (opening?.kind === "text" && opening.role === "user" && !hasOpeningUser) {
    return [opening, ...live];
  }
  return live;
}
