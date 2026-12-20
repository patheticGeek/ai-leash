import { listen } from "@tauri-apps/api/event";
import {
  forgetPrefetchedConversationHistory,
  getPrefetchedConversationHistory,
  setLiveStreamCheck,
} from "../../data/conversationHistory";
import { qk } from "../../data/keys";
import {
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
  messagesToEntries,
  updateToolCall,
} from "../../lib/chatEntries";
import {
  applyPlanEvent,
  type ChatPlans,
  NO_PLANS,
  plansFromMessages,
} from "../../lib/chatPlans";
import { createFrameBatcher, type FrameBatcher } from "../../lib/frameBatch";
import type {
  CompactionEvent,
  PlanEvent,
  RateLimitResume,
  ToolCallEvent,
  ToolCallUpdateEvent,
  ToolOutputEvent,
  ToolResultEvent,
  TurnReport,
  UsageTotals,
} from "../../lib/generated/chatEvents";
import type { GeneratingState } from "../../lib/generatingQuery";
import { pickedMentionsIn } from "../../lib/mentions";
import { queryClient } from "../../lib/queryClient";
import {
  type Attachment,
  api,
  type ContextUsagePayload,
  type FollowNotice,
  type PersistedMessage,
} from "../../lib/tauriApi";
import { useAppStore } from "../../store";

// Each open chat's live state — its transcript and everything else the
// `chat://{sessionId}/...` event stream drives (see
// `docs/features/agent-chat.md`) — kept here, outside React, rather than in
// `ChatPanel`. That's what lets a chat tab in the background be paused
// (`pauseWhenHidden` in `tabKinds.ts`): React's `<Activity mode="hidden">`
// tears down a hidden tab's effects, but these listeners aren't effects, so
// the reply keeps landing here and the chat shows all of it when it's shown
// again. While hidden it doesn't re-render at all: its store subscription is
// an effect too.
//
// A stream lives while something holds it (`retainChatStream`): the
// `ChatPanel` reading it, which also starts it, and the tab's keeper
// (`ChatStreamKeeper`), which sits outside the tab's `<Activity>` and so
// keeps holding it while the tab is hidden. When the last one lets go — the
// tab closes, or the primary chat switches conversation — its listeners go
// and its state is dropped; opening it again reloads it from disk.

export interface SubtaskThread {
  subSessionId: string;
  description: string;
  // Just what it started with (its prompt): the live transcript is the
  // store's `subAgentThreads[subSessionId]`, which its stream updates —
  // not this, so a sub-agent's chunks don't touch the parent's `entries`.
  entries: Entry[];
}

// Extends the shared `ToolEntry` shape with UI-only nesting for subtasks
// spawned by this specific tool call — not part of the shared type since
// sub-agents can't themselves spawn further subtasks, so their own entries
// (`SubtaskThread.entries` above) never need this.
export type PanelEntry =
  | Exclude<Entry, { kind: "tool" }>
  | (Extract<Entry, { kind: "tool" }> & { subtasks?: SubtaskThread[] });

export type EntriesUpdate = (prev: PanelEntry[]) => PanelEntry[];

export interface ContextUsage {
  prompt: number;
  completion: number;
  contextLength?: number;
}

// A pending usage limit (`chat://{id}/rate_limit`), whichever agent hit
// it. The backend records it from the prompt's error and owns the
// auto-resume timer, so it survives tab switches and app restarts.
export type RateLimitState = RateLimitResume;

export interface ChatStreamState {
  entries: PanelEntry[];
  // Until this is true an empty `entries` means "not loaded yet", not "no
  // messages" — `ChatEntryList` holds off on its empty state until then.
  historyLoaded: boolean;
  // Why the saved transcript couldn't be read, if it couldn't; the
  // transcript shows it with a Try again (`reloadChatHistory`).
  historyError: string | null;
  usage: ContextUsage | null;
  // What this chat has used so far, from the usage ledger
  // (`chat://{id}/usage_totals`): tokens by dimension and each reported
  // cost unit. `null` until the agent reports any.
  totals: UsageTotals | null;
  systemPrompt: string | null;
  // The error banner: a turn's `chat://{id}/error`, or whatever `ChatPanel`
  // reports (a failed send, `/clear`, …). Kept here so one that arrives
  // while the chat is hidden is still there when it's shown.
  error: string | null;
  // Set when this ACP agent couldn't resume its previous session (its own
  // session store expired or was cleared) — distinct from `error` since this
  // one offers a "start new" action rather than just reporting failure.
  // Cleared by `ChatPanel.tsx` right before it retries the connection (see
  // `Backend::warm`).
  acpRestoreFailed: string | null;
  // True when the connected ACP agent has no way to pick up this
  // conversation's prior history — it doesn't advertise `loadSession`, or
  // has never handled this conversation before. The backend emits this on
  // every connect, true or false, so it self-corrects on a reconnect.
  acpHistoryTruncated: boolean;
  rateLimit: RateLimitState | null;
  // The mode the agent last switched itself to (`chat://{id}/agent_mode`),
  // a new object per event so the same mode twice still counts —
  // `useChatSession` adopts it as this conversation's pick.
  agentMode: { mode: string } | null;
  // When the latest turn ended (`done`/`error`) — `useTurnDurations` freezes
  // a reply's "Worked for" at this, not at whenever a chat that was hidden
  // when it ended gets shown again.
  turnEndedAt: number | null;
  // The agent's current to-do list and plan-mode proposal
  // (`lib/chatPlans.ts`): what the pinned to-do list and the Plan tab show.
  plans: ChatPlans;
}

const EMPTY_STATE: ChatStreamState = {
  entries: [],
  historyLoaded: false,
  historyError: null,
  usage: null,
  totals: null,
  systemPrompt: null,
  error: null,
  acpRestoreFailed: null,
  acpHistoryTruncated: false,
  rateLimit: null,
  agentMode: null,
  turnEndedAt: null,
  plans: NO_PLANS,
};

// What a chat with no id yet (a still-unsent new thread) reads.
export const NEW_THREAD_STATE: ChatStreamState = {
  ...EMPTY_STATE,
  historyLoaded: true,
};

interface SubtaskStartPayload {
  callId: string | null;
  subSessionId: string;
  description: string;
  prompt: string;
  model: string;
  effort: string | null;
}

interface ChatStream {
  id: string;
  state: ChatStreamState;
  refs: number;
  // Began as a new thread: there's no history to load, then or after its
  // first message gave it an id (that message is already in `entries`).
  newThread: boolean;
  // Its listeners and loads, once started (`retainChatStream` with `start`).
  stop: (() => void) | null;
  // Bumped per (re)load of the saved transcript, so a stale one is ignored.
  loadAttempt: number;
  // Resolves once its `chat://{id}/...` listeners are registered.
  listening: Promise<void>;
  markListening: () => void;
  // The stream's updates to `entries`, applied together once per frame (see
  // `lib/frameBatch.ts`) — one store update per frame, not one per chunk.
  batch: FrameBatcher<EntriesUpdate>;
}

const streams = new Map<string, ChatStream>();
setLiveStreamCheck((id) => streams.has(id));
// Per id rather than per stream, so a subscriber outlives a stream being
// dropped and made again.
const subscribers = new Map<string, Set<() => void>>();

function notify(id: string) {
  for (const listener of subscribers.get(id) ?? []) listener();
}

function patch(stream: ChatStream, changes: Partial<ChatStreamState>) {
  if (streams.get(stream.id) !== stream) return;
  stream.state = { ...stream.state, ...changes };
  notify(stream.id);
}

function create(id: string, newThread: boolean): ChatStream {
  // The transcript `openConversation` already fetched while switching here,
  // if any, so the first paint already shows it (dropped once it's started).
  const prefetched = newThread
    ? undefined
    : getPrefetchedConversationHistory(id);
  let markListening = () => {};
  const listening = new Promise<void>((resolve) => {
    markListening = resolve;
  });
  const stream: ChatStream = {
    id,
    state: newThread
      ? NEW_THREAD_STATE
      : {
          ...EMPTY_STATE,
          ...(prefetched ? fromHistory(prefetched) : {}),
          historyLoaded: prefetched !== undefined,
        },
    refs: 0,
    newThread,
    stop: null,
    loadAttempt: 0,
    listening,
    markListening,
    batch: createFrameBatcher<EntriesUpdate>((updates) =>
      patch(stream, {
        entries: updates.reduce(
          (acc, update) => update(acc),
          stream.state.entries,
        ),
      }),
    ),
  };
  streams.set(id, stream);
  return stream;
}

// A saved transcript's entries and the plans it leaves the chat with.
function fromHistory(
  messages: PersistedMessage[],
): Pick<ChatStreamState, "entries" | "plans"> {
  return {
    entries: messagesToEntries(messages),
    plans: plansFromMessages(messages),
  };
}

function streamFor(id: string): ChatStream {
  return streams.get(id) ?? create(id, false);
}

/** `id`'s current state, for `useSyncExternalStore`. */
export function chatStreamState(id: string): ChatStreamState {
  return streamFor(id).state;
}

/** Like `chatStreamState`, but null for a chat nothing has opened. */
export function peekChatStream(id: string): ChatStreamState | null {
  return streams.get(id)?.state ?? null;
}

export function subscribeChatStream(id: string, listener: () => void) {
  let set = subscribers.get(id);
  if (!set) {
    set = new Set();
    subscribers.set(id, set);
  }
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0 && subscribers.get(id) === set) subscribers.delete(id);
  };
}

/** A new thread's first message just gave it `id`: its stream starts from
 * what's on screen, with no history to load. */
export function startNewThreadStream(id: string) {
  const existing = streams.get(id);
  if (existing) {
    existing.newThread = true;
    if (!existing.stop) patch(existing, NEW_THREAD_STATE);
    return;
  }
  create(id, true);
}

/** Holds `id`'s stream open until the returned release is called; `start`
 * also starts it (its listeners and history load) if it isn't yet. */
export function retainChatStream(
  id: string,
  { start }: { start: boolean },
): () => void {
  const stream = streamFor(id);
  stream.refs++;
  if (start && !stream.stop) startStream(stream);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    stream.refs--;
    // After this commit's effects: a remount holding the same chat (the
    // primary chat's per-switch key, StrictMode's double effects) takes it
    // straight back.
    queueMicrotask(() => {
      if (stream.refs > 0 || streams.get(id) !== stream) return;
      stream.stop?.();
      stream.batch.discard();
      streams.delete(id);
      notify(id);
    });
  };
}

/** Resolves once `id`'s listeners are registered — awaited by a new
 * thread's first send, made before its chat has even re-rendered with its
 * id. Without it, the first chunks of the reply could be emitted before
 * anything listens for them. */
export function whenChatStreamListening(id: string): Promise<void> {
  return streamFor(id).listening;
}

/** For everything outside the stream (`ChatPanel`'s optimistic user
 * message, `/clear`, …): applies the queued stream updates first, so an
 * update made after an event still lands after it. These setters are for an
 * open chat; one that's already closed is left alone, not made again. */
export function setChatStreamEntries(
  id: string,
  update: PanelEntry[] | EntriesUpdate,
) {
  const stream = streams.get(id);
  if (!stream) return;
  stream.batch.flush();
  const entries =
    typeof update === "function" ? update(stream.state.entries) : update;
  // A cleared transcript (`/clear`) takes its plans with it.
  patch(
    stream,
    entries.length === 0 ? { entries, plans: NO_PLANS } : { entries },
  );
}

export function setChatStreamError(id: string, error: string | null) {
  const stream = streams.get(id);
  if (stream && stream.state.error !== error) patch(stream, { error });
}

export function setChatStreamUsage(id: string, usage: ContextUsage | null) {
  const stream = streams.get(id);
  if (stream) patch(stream, { usage });
}

export function clearAcpRestoreFailed(id: string) {
  const stream = streams.get(id);
  if (stream) patch(stream, { acpRestoreFailed: null });
}

/** The transcript's Try again, after its saved copy couldn't be read. */
export function reloadChatHistory(id: string) {
  const stream = streams.get(id);
  if (stream?.stop) loadHistory(stream);
}

function loadHistory(stream: ChatStream) {
  const attempt = ++stream.loadAttempt;
  patch(stream, { historyLoaded: false, historyError: null });
  api
    .loadConversationHistory(stream.id)
    .then((messages) => {
      if (stream.loadAttempt !== attempt) return;
      const loaded = fromHistory(messages);
      // Doesn't clobber a live event that already arrived while this load
      // was in flight.
      if (loaded.entries.length > 0 && stream.state.entries.length === 0) {
        setChatStreamEntries(stream.id, loaded.entries);
      }
      if (stream.state.plans === NO_PLANS)
        patch(stream, { plans: loaded.plans });
    })
    .catch((e: unknown) => {
      if (stream.loadAttempt === attempt) {
        patch(stream, { historyError: String(e) });
      }
    })
    .finally(() => {
      if (stream.loadAttempt === attempt)
        patch(stream, { historyLoaded: true });
    });
}

function addSubtaskThread(
  prev: PanelEntry[],
  callId: string,
  subSessionId: string,
  description: string,
  firstEntries: Entry[],
): PanelEntry[] {
  return prev.map((entry) =>
    entry.kind === "tool" &&
    entry.callId === callId &&
    // Idempotent: a raced duplicate event mustn't nest this sub-agent's
    // thread twice under the tool call.
    !entry.subtasks?.some((t) => t.subSessionId === subSessionId)
      ? {
          ...entry,
          subtasks: [
            ...(entry.subtasks ?? []),
            { subSessionId, description, entries: firstEntries },
          ],
        }
      : entry,
  );
}

function startStream(stream: ChatStream) {
  const id = stream.id;
  let stopped = false;
  const unlistens: Promise<() => void>[] = [];
  const set = (changes: Partial<ChatStreamState>) => {
    if (!stopped) patch(stream, changes);
  };
  // Every event that changes `entries` goes through the batch, in order.
  const update = (fn: EntriesUpdate) => {
    if (!stopped) stream.batch.push(fn);
  };
  stream.stop = () => {
    stopped = true;
    stream.loadAttempt++;
    for (const u of unlistens) u.then((f) => f());
  };

  if (!stream.newThread) {
    // Read again now, not just at creation: this is the freshest copy.
    const prefetched = getPrefetchedConversationHistory(id);
    if (prefetched) {
      // Consumed — a later open must read fresh, not this copy.
      forgetPrefetchedConversationHistory(id);
      set({ ...fromHistory(prefetched), historyLoaded: true });
    } else {
      loadHistory(stream);
    }
  }

  // Opened while a turn was running: the saved transcript it started from
  // was read before the listeners below were registered, so any chunk
  // emitted in between never reached `entries` (switch away mid-reply, come
  // back, and the reply could stop at its first word). The turn's `done`
  // re-reads the transcript once, when the backend has written all of it.
  let resyncOnDone =
    !stream.newThread &&
    (queryClient.getQueryData<GeneratingState>(qk.generating(id))?.active ??
      false);

  api
    .getRateLimitResume(id)
    .then((pending) => {
      if (!stream.state.rateLimit) set({ rateLimit: pending });
    })
    .catch(() => {});

  const on = <P>(event: string, handler: (payload: P) => void) =>
    unlistens.push(
      listen<P>(`chat://${id}/${event}`, (e) => handler(e.payload)),
    );

  on<string | null>("system_prompt", (systemPrompt) => set({ systemPrompt }));
  // The `chatEntries.ts` helpers below only know the shared `Entry` union,
  // not a live tool entry's `subtasks` — but they copy entries they change
  // with a spread, so the field survives. The casts are safe on that
  // basis.
  on<string>("thinking", (p) =>
    update((prev) => appendThinking(prev as Entry[], p) as PanelEntry[]),
  );
  on<string>("chunk", (p) =>
    update((prev) => appendChunk(prev as Entry[], p) as PanelEntry[]),
  );
  // The agent started a new message (a new ACP `messageId`) or sent a
  // status line mid-tool-call — see `acp/mapping.rs`.
  on<null>("message_break", () =>
    update((prev) => breakMessage(prev as Entry[]) as PanelEntry[]),
  );
  on<string>("status", (p) =>
    update((prev) => appendStatus(prev as Entry[], p) as PanelEntry[]),
  );
  on<CompactionEvent>("compaction", (p) =>
    update(
      (prev) =>
        appendCompaction(prev as Entry[], p, Date.now()) as PanelEntry[],
    ),
  );
  on<null>("turn_start", () =>
    update(
      (prev) => appendTurnStart(prev as Entry[], Date.now()) as PanelEntry[],
    ),
  );
  on<Attachment>("attachment", (p) =>
    update((prev) => appendAttachment(prev as Entry[], p) as PanelEntry[]),
  );
  on<ToolCallEvent>("tool_call", (p) =>
    update((prev) => appendToolCall(prev as Entry[], p) as PanelEntry[]),
  );
  on<ToolResultEvent>("tool_result", (p) =>
    update((prev) => applyToolResult(prev as Entry[], p) as PanelEntry[]),
  );
  on<ToolCallUpdateEvent>("tool_call_update", (p) =>
    update((prev) => updateToolCall(prev as Entry[], p) as PanelEntry[]),
  );
  on<ToolOutputEvent>("tool_output", (p) =>
    update((prev) => applyToolOutput(prev as Entry[], p) as PanelEntry[]),
  );
  on<PlanEvent>("plan", (p) => {
    update((prev) => applyPlan(prev as Entry[], p) as PanelEntry[]);
    set({ plans: applyPlanEvent(stream.state.plans, p) });
  });

  // Context usage: Rust keeps each conversation's latest figure for the
  // app's lifetime (`chat::usage`), so seed from it — the chat may have
  // reported usage while it was closed — then follow the live event. `null`
  // means the backend dropped it (cleared/deleted). A live event that lands
  // before the seed resolves is newer, so the seed yields.
  let usageHeard = false;
  const toUsage = (u: ContextUsagePayload | null): ContextUsage | null =>
    u
      ? {
          prompt: u.promptTokens,
          completion: u.completionTokens,
          contextLength: u.contextLength,
        }
      : null;
  on<ContextUsagePayload | null>("usage", (u) => {
    usageHeard = true;
    set({ usage: toUsage(u) });
  });
  api
    .getContextUsage(id)
    .then((u) => {
      if (!usageHeard && u) set({ usage: toUsage(u) });
    })
    .catch(() => {});
  // The chat's ledger totals, seeded and followed the same way.
  let totalsHeard = false;
  on<UsageTotals | null>("usage_totals", (totals) => {
    totalsHeard = true;
    set({ totals });
  });
  api
    .getUsageTotals(id)
    .then((totals) => {
      if (!totalsHeard && totals) set({ totals });
    })
    .catch(() => {});
  // A finished turn's figures (cost, denials, compactions), shown in its
  // footer — kept on the entry that opened the turn.
  on<TurnReport>("turn_report", (p) =>
    update((prev) => attachTurnReport(prev as Entry[], p) as PanelEntry[]),
  );

  // Whether a turn is in flight isn't tracked here — `ChatPanel` derives
  // `sending` from the backend-driven `generating` state. `done` only marks
  // when the turn ended, and resyncs a transcript opened mid-turn: the
  // backend has saved the whole turn by then, so the saved copy replaces
  // whatever the live stream missed before it was listened to.
  on("done", () => {
    set({ turnEndedAt: Date.now() });
    if (!resyncOnDone) return;
    resyncOnDone = false;
    api
      .loadConversationHistory(id)
      .then((messages) => {
        const saved = fromHistory(messages);
        if (saved.entries.length > 0) {
          update(() => saved.entries);
          set({ plans: saved.plans });
        }
      })
      .catch(() => {});
  });
  on<string>("error", (error) => set({ error, turnEndedAt: Date.now() }));
  on<RateLimitState | null>("rate_limit", (rateLimit) => set({ rateLimit }));
  // A prompt the backend sent on the user's behalf — the rate-limit
  // auto-resume (just its text) or a queued message (`chat/queue.rs`, with
  // its files). Typed messages are added optimistically by `ChatPanel`.
  on<string | { content: string; attachments: Attachment[] }>(
    "user_message",
    (p) => {
      const { content, attachments = [] } =
        typeof p === "string" ? { content: p, attachments: [] } : p;
      update((prev) => [
        ...prev,
        {
          kind: "text",
          role: "user",
          content,
          time: Date.now(),
          mentions: pickedMentionsIn(content),
          ...(attachments.length > 0 ? { attachments } : {}),
        },
      ]);
    },
  );
  // Another chat's message to this one (`board::messaging`): a turn
  // answering it follows on its own.
  on<{ from: string; content: string }>("agent_message", (p) =>
    update((prev) => [
      ...prev,
      {
        kind: "text",
        role: "user",
        content: p.content,
        time: Date.now(),
        from: p.from,
      },
    ]),
  );
  // A note another chat left without starting a turn here.
  on<{ from: string; content: string; notice: FollowNotice | null }>(
    "board_note",
    (p) =>
      update((prev) => [
        ...prev,
        {
          kind: "note",
          from: p.from,
          content: p.content,
          time: Date.now(),
          ...(p.notice ? { notice: p.notice } : {}),
        },
      ]),
  );
  on<string>("acp_session_restore_failed", (acpRestoreFailed) =>
    set({ acpRestoreFailed }),
  );
  on<boolean>("acp_history_truncated", (acpHistoryTruncated) =>
    set({ acpHistoryTruncated }),
  );
  // A title the agent itself picked (ACP `session_info_update`).
  on<string | null>("title", (title) => {
    if (!stopped && title !== null) {
      useAppStore.getState().setConversationTitle(id, title);
    }
  });
  // The agent changed its own mode (e.g. left plan mode once a plan was
  // approved). Rust only sends this for the agent's own changes, never as an
  // echo of a pick made here.
  on<string>("agent_mode", (mode) => set({ agentMode: { mode } }));

  // A `spawn_sub_agent` tool call spawns an isolated sub-agent with its own
  // chat://{subSessionId}/... event stream, one per concurrently spawned
  // subtask (a single `spawn_sub_agent` call can request several). Each is
  // followed from here, into the store's `subAgentThreads`.
  on<SubtaskStartPayload>("subtask_start", (p) => {
    if (stopped) return;
    const { subSessionId, description, prompt } = p;
    const callId = String(p.callId);
    const { setSubAgentEntries } = useAppStore.getState();

    // The backend persists the prompt as the sub-agent's first user message
    // before it streams anything, but never emits it — seed it here so the
    // live thread matches what a reload from disk shows. Also marks the
    // thread as populated, so `SubAgentChatTab` doesn't fetch from disk and
    // clobber the live entries.
    const promptEntry: Entry = {
      kind: "text",
      role: "user",
      content: prompt,
      time: Date.now(),
    };
    update((prev) =>
      addSubtaskThread(prev, callId, subSessionId, description, [promptEntry]),
    );
    setSubAgentEntries(subSessionId, () => [promptEntry]);
    // Its status (running → done/error) isn't tracked here: the Sub Agents
    // list is a query (`useSubAgents`) refreshed by the global
    // `agent://lifecycle` event, which can't be missed the way a
    // per-sub-agent listener registered only after this event could.
    //
    // Its stream only feeds the store's `subAgentThreads` (itself batched
    // per frame — `store/subAgentSlice.ts`), never this conversation's
    // `entries`: the thread's row under the tool call (`SubAgentThreads`)
    // reads it from there, so a sub-agent's chunks don't re-render the
    // parent's whole transcript.
    const follow = <P>(
      event: string,
      apply: (prev: Entry[], payload: P) => Entry[],
    ) =>
      unlistens.push(
        listen<P>(`chat://${subSessionId}/${event}`, (ev) => {
          if (stopped) return;
          setSubAgentEntries(subSessionId, (prev) => apply(prev, ev.payload));
        }),
      );
    follow<string>("thinking", appendThinking);
    follow<string>("chunk", appendChunk);
    follow<ToolCallEvent>("tool_call", appendToolCall);
    follow<ToolResultEvent>("tool_result", applyToolResult);
    follow<ToolCallUpdateEvent>("tool_call_update", updateToolCall);
    follow<ToolOutputEvent>("tool_output", applyToolOutput);
    follow<PlanEvent>("plan", applyPlan);
    follow<string>("status", appendStatus);
    follow<CompactionEvent>("compaction", (prev, p) =>
      appendCompaction(prev, p, Date.now()),
    );
    follow<null>("message_break", breakMessage);
  });

  // Only the top-level listeners above — the per-sub-agent ones are added
  // later, from inside `subtask_start`.
  Promise.all(unlistens).then(() => stream.markListening());
}
