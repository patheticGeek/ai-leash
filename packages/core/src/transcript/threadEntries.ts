import { splitMentions } from "../text/mentions.ts";
import type {
  AgentSwitchEvent,
  CompactionEvent,
  Plan,
  PlanEvent,
  ToolCallEvent,
  ToolCallUpdateEvent,
  ToolOutputEvent,
  ToolResultEvent,
  TurnReport,
} from "../types/generated/threadEvents.ts";
import type {
  Attachment,
  FollowNotice,
  PersistedMessage,
} from "../types/threads.ts";

export interface TextEntry {
  kind: "text";
  role: "user" | "assistant";
  content: string;
  time: number;
  // Only ever set on entries rehydrated from disk (see `messagesToEntries`):
  // on the turn's last reply text, or on the user message that opened a
  // turn which ended without one. A turn just-finished live gets its
  // duration from `ThreadView`'s own timer instead (see `turnDurations`
  // there).
  durationSeconds?: number;
  // A user-role message another thread sent (a task's thread or the
  // project thread), rather than one the user typed.
  from?: string;
  // Files/folders the message `@`-mentioned (user messages only) — shown as
  // chips under it. See `lib/mentions.ts`.
  mentions?: string[];
  // The threads it mentioned (`@thread:<handle>`, user messages only), by full
  // id — shown as chips where the text names them. See `lib/mentions.ts`.
  threads?: string[];
  // Files the user attached to it, or images an ACP agent sent in its reply
  // — see `AttachmentChips`.
  attachments?: Attachment[];
  // The agent started another message after this one (a new ACP
  // `messageId`, `thread://{id}/message_break`), so the next chunk doesn't
  // extend it. Live only: on reload each message is its own row anyway.
  isClosed?: boolean;
  // On a message that opened a turn (user role): what the agent reported
  // the turn added up to (`thread://{id}/turn_report`, or the saved
  // `turnReport`). Shown at the turn's end, not here (`turnReportPlacement`).
  report?: TurnReport;
}

// A note another thread left without waking this one — a task's
// update the project thread isn't following, say. See `board::messaging`.
export interface NoteEntry {
  kind: "note";
  from: string | null;
  content: string;
  time: number;
  // A follow event about the task thread `from` (started, taken over, handed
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
  // What the call has output so far while it runs (`thread://{id}/tool_output`),
  // shown until its result replaces it; never stored.
  liveOutput?: string;
  // An ACP call's tool kind (`read`, `edit`, `execute`, …) and the files
  // it's about; absent for native tools.
  toolKind?: string;
  locations?: string[];
}

// A status line an agent sent mid-turn rather than reply text (a notice,
// say) — see `acp/mapping.rs`. Shown as a row of the turn's activity, like
// a tool call.
export interface StatusEntry {
  kind: "status";
  content: string;
}

// The agent's plan (`thread://{id}/plan`): a checklist, or a proposal with
// its approval. One per plan id per turn, updated in place as it changes.
export interface PlanEntry {
  kind: "plan";
  planId: string;
  plan: Plan;
}

// The agent started a turn of its own, with no prompt (Claude Code picking
// up a background task it was waiting on; `acp::events::push_turn_start`).
// Not shown: it starts a new turn in the transcript's grouping
// (`entryGrouping.ts`), so that turn gets its own fold and time.
export interface TurnStartEntry {
  kind: "turn_start";
  time: number;
  // What that turn added up to, as on a user message (`TextEntry.report`).
  report?: TurnReport;
  // How long that turn took, when it ended without a reply (as on a user
  // message, `TextEntry.durationSeconds`).
  durationSeconds?: number;
}

// The context was compacted (`thread://{id}/compaction`): the agent's own
// compaction, or the native "/compact". Shown as a divider across the
// transcript, with Show for the summary the agent kept when it says.
// `compactionId` is the agent's id for it, live only: a later event with
// the same id replaces the summary.
export interface CompactionEntry {
  kind: "compaction";
  summary?: string;
  compactionId?: string;
  time: number;
}

// The thread moved to another agent between turns
// (`thread://{id}/agent_switch`, `thread::agent_switch`): a divider across
// the transcript saying who and which model before and after, and how the
// new agent got the earlier thread once that's known.
export interface AgentSwitchEntry {
  kind: "agent_switch";
  change: AgentSwitchEvent;
  time: number;
}

export type Entry =
  | TextEntry
  | ThinkingEntry
  | ToolEntry
  | NoteEntry
  | StatusEntry
  | PlanEntry
  | TurnStartEntry
  | CompactionEntry
  | AgentSwitchEntry;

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

// The agent started a new message (`thread://{id}/message_break`): the open
// reply or thought is finished, so the next chunk starts its own entry.
export function breakMessage(prev: Entry[]): Entry[] {
  const last = prev[prev.length - 1];
  if (last?.kind === "text" && last.role === "assistant" && !last.isClosed) {
    return [...prev.slice(0, -1), { ...last, isClosed: true }];
  }
  return finishThinking(prev);
}

// The agent started a turn of its own (`thread://{id}/turn_start`): whatever
// was open is finished, so its reply starts a new entry after the marker.
export function appendTurnStart(prev: Entry[], time: number): Entry[] {
  return [...breakMessage(prev), { kind: "turn_start", time }];
}

// A compaction (`thread://{id}/compaction`): a new entry, or, for an id
// already shown, that entry with the summary it now has.
export function appendCompaction(
  prev: Entry[],
  event: CompactionEvent,
  time: number,
): Entry[] {
  const summary = event.summary ?? undefined;
  const compactionId = event.compactionId ?? undefined;
  const at =
    compactionId === undefined
      ? -1
      : prev.findIndex(
          (e) => e.kind === "compaction" && e.compactionId === compactionId,
        );
  if (at >= 0) {
    const next = [...prev];
    next[at] = { ...(prev[at] as CompactionEntry), summary };
    return next;
  }
  return [
    ...breakMessage(prev),
    {
      kind: "compaction",
      ...(summary ? { summary } : {}),
      ...(compactionId ? { compactionId } : {}),
      time,
    },
  ];
}

// An agent switch's divider text: "Claude Code · Opus → GitHub Copilot ·
// Auto", then, while the previous agent writes the new one a handoff note,
// "Generating handoff…", or that the new agent started without the
// earlier thread when that failed.
export function agentSwitchLabel(change: AgentSwitchEvent): string {
  const side = (s: AgentSwitchEvent["from"]) =>
    s.model ? `${s.agent} · ${s.model}` : s.agent;
  const label = `${side(change.from)} → ${side(change.to)}`;
  switch (change.handoff) {
    case "generating":
      return `${label} · Generating handoff…`;
    case "handedOff":
      return change.note ? `${label} · Handoff note` : label;
    case "failed":
      return `${label} · Started without the earlier thread`;
    default:
      return label;
  }
}

// An `agent_switch` row's content (an `AgentSwitchEvent` as JSON), or
// null when it isn't one.
function agentSwitchFromRow(content: string): AgentSwitchEvent | null {
  try {
    const change = JSON.parse(content) as AgentSwitchEvent;
    return typeof change?.from?.agent === "string" &&
      typeof change?.to?.agent === "string"
      ? change
      : null;
  } catch {
    return null;
  }
}

// An agent switch (`thread://{id}/agent_switch`). The divider goes before
// the message the user just sent (shown before the backend saved the
// divider), and an update for the switch already shown (how the earlier
// thread was handed over) replaces that one: the latest divider, when at
// most one turn has opened since.
export function appendAgentSwitch(
  prev: Entry[],
  change: AgentSwitchEvent,
  time: number,
): Entry[] {
  const opensTurn = (e: Entry) =>
    (e.kind === "text" && e.role === "user") || e.kind === "turn_start";
  let at = prev.length - 1;
  while (at >= 0 && prev[at]?.kind !== "agent_switch") at--;
  if (at >= 0 && prev.slice(at + 1).filter(opensTurn).length <= 1) {
    const next = [...prev];
    next[at] = { ...(prev[at] as AgentSwitchEntry), change };
    return next;
  }
  const entry: AgentSwitchEntry = { kind: "agent_switch", change, time };
  const last = prev[prev.length - 1];
  if (last && opensTurn(last)) {
    return [...prev.slice(0, -1), entry, last];
  }
  return [...breakMessage(prev), entry];
}

// The turn that just ended reported its figures: they go on the entry that
// opened it, the latest user message or `turn_start` (the backend links
// them to the same row, `db::close_ledger_turn`).
export function attachTurnReport(prev: Entry[], report: TurnReport): Entry[] {
  for (let i = prev.length - 1; i >= 0; i--) {
    const e = prev[i];
    if ((e.kind === "text" && e.role === "user") || e.kind === "turn_start") {
      const next = prev.slice();
      next[i] = { ...e, report };
      return next;
    }
  }
  return prev;
}

export function appendStatus(prev: Entry[], payload: string): Entry[] {
  return [...finishThinking(prev), { kind: "status", content: payload }];
}

// `time` stamps a new reply entry: now, unless a replay (`applyThreadEvent`
// in a demo) says when.
export function appendChunk(
  prev: Entry[],
  payload: string,
  time: number = Date.now(),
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
      { ...last, content: last.content + payload },
    ];
  }
  return [
    ...withFinishedThinking,
    { kind: "text", role: "assistant", content: payload, time },
  ];
}

// An image the agent sent mid-reply (`thread://{id}/attachment`): added to the
// assistant message being streamed, or one started for it.
export function appendAttachment(
  prev: Entry[],
  attachment: Attachment,
  time: number = Date.now(),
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
      time,
      attachments: [attachment],
    },
  ];
}

function toolEntry(
  id: string | null,
  name: string,
  args: unknown,
  toolKind: string | null | undefined,
  locations: string[] | undefined,
): ToolEntry {
  return {
    kind: "tool",
    callId: String(id),
    name,
    args,
    ...(toolKind ? { toolKind } : {}),
    ...(locations?.length ? { locations } : {}),
  };
}

export function appendToolCall(prev: Entry[], payload: ToolCallEvent): Entry[] {
  return [
    ...finishThinking(prev),
    toolEntry(
      payload.id,
      payload.name,
      payload.arguments,
      payload.kind,
      payload.locations,
    ),
  ];
}

export function applyToolResult(
  prev: Entry[],
  payload: ToolResultEvent,
): Entry[] {
  return prev.map((entry) => {
    if (entry.kind !== "tool" || entry.callId !== String(payload.id))
      return entry;
    const { liveOutput: _, ...rest } = entry;
    return { ...rest, result: payload.result };
  });
}

// What a running call has output so far (`thread://{id}/tool_output`), whole
// each time. A call that already has its result keeps it.
export function applyToolOutput(
  prev: Entry[],
  payload: ToolOutputEvent,
): Entry[] {
  return prev.map((entry) =>
    entry.kind === "tool" &&
    entry.callId === payload.id &&
    entry.result === undefined
      ? { ...entry, liveOutput: payload.output }
      : entry,
  );
}

// What an ACP agent told us about a call after it started
// (`thread://{id}/tool_call_update`): a proper title, its input, its kind or
// files. Only the fields it sets change.
export function updateToolCall(
  prev: Entry[],
  payload: ToolCallUpdateEvent,
): Entry[] {
  return prev.map((entry) => {
    if (entry.kind !== "tool" || entry.callId !== payload.id) return entry;
    return {
      ...entry,
      ...(payload.name !== undefined ? { name: payload.name } : {}),
      ...(payload.arguments !== undefined ? { args: payload.arguments } : {}),
      ...(payload.kind !== undefined ? { toolKind: payload.kind } : {}),
      ...(payload.locations !== undefined
        ? { locations: payload.locations }
        : {}),
    };
  });
}

// The index of the current turn's first entry: just after the last user
// message (0 when there's none).
function turnStart(prev: Entry[]): number {
  for (let i = prev.length - 1; i >= 0; i--) {
    const e = prev[i];
    if (e.kind === "text" && e.role === "user") return i + 1;
  }
  return 0;
}

// The agent's plan changed (`thread://{id}/plan`). The same plan id this turn
// is updated where it is; a new one (or one from an earlier turn) is added
// at the end, the way the backend writes its `plan` rows. `plan: null`
// removes this turn's.
export function applyPlan(prev: Entry[], payload: PlanEvent): Entry[] {
  const start = turnStart(prev);
  const at = prev.findIndex(
    (e, i) => i >= start && e.kind === "plan" && e.planId === payload.planId,
  );
  if (payload.plan === null) {
    return at < 0 ? prev : prev.filter((_, i) => i !== at);
  }
  const entry: PlanEntry = {
    kind: "plan",
    planId: payload.planId,
    plan: payload.plan,
  };
  if (at >= 0) return prev.map((e, i) => (i === at ? entry : e));
  return [...finishThinking(prev), entry];
}

// A persisted `plan` row's content: the `PlanEvent` it was written from.
function planFromRow(content: string): PlanEntry | null {
  try {
    const event = JSON.parse(content) as PlanEvent;
    return event.plan
      ? { kind: "plan", planId: event.planId, plan: event.plan }
      : null;
  } catch {
    return null;
  }
}

export function isToolError(result: string | undefined): boolean {
  return result?.startsWith("Error:") ?? false;
}

function isPendingTool(e: Entry): e is Extract<Entry, { kind: "tool" }> {
  return e.kind === "tool" && e.result === undefined;
}

// The tool calls a background result is saved as
// (`thread::open_background_turn`): a sub-agent's result, a background
// terminal's exit.
const BACKGROUND_RESULT_TOOLS = new Set([
  "sub_agent_result",
  "terminal_exited",
]);

// Rebuilds a display `Entry[]` from persisted, whole (non-streamed) messages
// loaded from disk — used once, on mount, to hydrate a thread's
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
      const split = splitMentions(message.content);
      const { text, mentions } = split;
      const threads = message.threads ?? split.threads;
      entries.push({
        kind: "text",
        role: "user",
        content: text,
        ...(mentions.length > 0 ? { mentions } : {}),
        ...(threads.length > 0 ? { threads } : {}),
        ...(message.attachments?.length
          ? { attachments: message.attachments }
          : {}),
        time: message.createdAt * 1000,
        ...(message.fromThreadId ? { from: message.fromThreadId } : {}),
        ...(message.turnReport ? { report: message.turnReport } : {}),
      });
    } else if (message.role === "event") {
      entries.push({
        kind: "note",
        from: message.fromThreadId,
        content: message.content,
        time: message.createdAt * 1000,
        ...(message.notice ? { notice: message.notice } : {}),
      });
    } else if (message.role === "status") {
      entries.push({ kind: "status", content: message.content });
    } else if (message.role === "turn_start") {
      entries.push({
        kind: "turn_start",
        time: message.createdAt * 1000,
        ...(message.turnReport ? { report: message.turnReport } : {}),
      });
    } else if (message.role === "compaction") {
      entries.push({
        kind: "compaction",
        ...(message.content.trim() ? { summary: message.content } : {}),
        time: message.createdAt * 1000,
      });
    } else if (message.role === "agent_switch") {
      const change = agentSwitchFromRow(message.content);
      if (change) {
        entries.push({
          kind: "agent_switch",
          change,
          time: message.createdAt * 1000,
        });
      }
    } else if (message.role === "plan") {
      const plan = planFromRow(message.content);
      if (plan) entries.push(plan);
    } else if (message.role === "thinking") {
      if (message.content) {
        entries.push({
          kind: "thinking",
          content: message.content,
          done: true,
        });
      }
    } else if (message.role === "assistant") {
      // A background result opens the turn reacting to it, after a
      // `turn_start` (`thread::open_background_turn`); a thread saved before
      // those were written gets one here, so that turn still shows, folds
      // and is timed apart from the one before. Results that came in together
      // share the turn the first one opened.
      const last = entries[entries.length - 1];
      if (
        message.toolCalls?.some((call) =>
          BACKGROUND_RESULT_TOOLS.has(call.function.name),
        ) &&
        last?.kind !== "turn_start" &&
        !(last?.kind === "tool" && BACKGROUND_RESULT_TOOLS.has(last.name))
      ) {
        entries.push({ kind: "turn_start", time: message.createdAt * 1000 });
      }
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
      } else if (message.durationSeconds != null) {
        timeTurn(entries, message.durationSeconds);
      }
      for (const call of message.toolCalls ?? []) {
        const entry = toolEntry(
          call.id,
          call.function.name,
          call.function.arguments,
          call.kind,
          call.locations,
        );
        entries.push(
          call.result == null ? entry : { ...entry, result: call.result },
        );
      }
    } else if (message.role === "tool") {
      const pending = entries.find(isPendingTool);
      if (pending) pending.result = message.content;
    }
  }
  return entries;
}

// A turn's time saved on a row that shows no text (the backend times the
// turn's last assistant row, which is a tool call's when the turn ended on
// one): it goes on the turn's last reply text, or, when the turn has none,
// on the message that opened it, where `useTurnDurations` looks for it.
function timeTurn(entries: Entry[], seconds: number) {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (
      (e.kind === "text" && e.role === "assistant") ||
      (e.kind === "text" && e.role === "user") ||
      e.kind === "turn_start"
    ) {
      if (e.durationSeconds == null)
        entries[i] = { ...e, durationSeconds: seconds };
      return;
    }
  }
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
