import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  forgetPrefetchedConversationHistory,
  getPrefetchedConversationHistory,
} from "../../../data/conversationHistory";
import { qk } from "../../../data/keys";
import {
  appendAttachment,
  appendChunk,
  appendStatus,
  appendThinking,
  appendToolCall,
  applyToolResult,
  breakMessage,
  type Entry,
  messagesToEntries,
  type ToolCallArgsPayload,
  type ToolCallPayload,
  type ToolCallTitlePayload,
  type ToolResultPayload,
  updateToolArgs,
  updateToolTitle,
} from "../../../lib/chatEntries";
import { createFrameBatcher, type FrameBatcher } from "../../../lib/frameBatch";
import type { GeneratingState } from "../../../lib/generatingQuery";
import { pickedMentionsIn } from "../../../lib/mentions";
import { queryClient } from "../../../lib/queryClient";
import { type Attachment, api, type FollowNotice } from "../../../lib/tauriApi";
import { useAppStore } from "../../../store";

export interface SubtaskThread {
  subSessionId: string;
  description: string;
  // Just what it started with (its prompt): the live transcript is the
  // store's `subAgentThreads[subSessionId]`, which its stream updates —
  // not this, so a sub-agent's chunks don't touch the parent's `entries`.
  entries: Entry[];
}

// The output of a local command that belongs in the transcript (currently
// just "/compact"'s summary — "/help" shows in its own overlay instead) —
// never sent through `push_message`/persisted, so it can't round-trip
// through `messagesToEntries` like every other `Entry` kind; it only ever
// exists in this hook's own `entries` state for the rest of the session.
export interface LocalInfoEntry {
  kind: "info";
  content: string;
  time: number;
}

// Extends the shared `ToolEntry` shape with UI-only nesting for subtasks
// spawned by this specific tool call — not part of the shared type since
// sub-agents can't themselves spawn further subtasks, so their own entries
// (`SubtaskThread.entries` above) never need this.
export type PanelEntry =
  | Exclude<Entry, { kind: "tool" }>
  | (Extract<Entry, { kind: "tool" }> & { subtasks?: SubtaskThread[] })
  | LocalInfoEntry;

interface SubtaskStartPayload {
  callId: string | null;
  subSessionId: string;
  description: string;
  prompt: string;
  model: string;
  effort: string | null;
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
    // Idempotent — React StrictMode double-invokes this hook's effect in dev,
    // and its async cleanup (`listen()`'s unlisten, itself a promise) can
    // leave two `subtask_start` listeners briefly live; without this a raced
    // event would nest this sub-agent's thread twice under the tool call.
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

type EntriesUpdate = (prev: PanelEntry[]) => PanelEntry[];

// Owns this conversation's transcript (`entries`), token usage, and system
// prompt — everything driven by the `chat://{sessionId}/...` event stream
// (see `docs/features/agent-chat.md`) plus the one-time history load on
// mount. Doesn't own whether a turn is in flight (`sending` in
// `ChatPanel.tsx` is derived from backend-global state, not from this
// stream — see its own doc comment) or the error banner text (reported up
// via `setError` instead, since plenty of other, non-streaming actions in
// `ChatPanel.tsx` set it too).
//
// `sessionId` is null for a still-unsent new thread: nothing to load or
// listen to. When its first message gives it an id, the listeners attach
// then — `whenListening` is how the send waits for that.
export function useChatStream(
  sessionId: string | null,
  setError: (message: string) => void,
) {
  const setSubAgentEntries = useAppStore((s) => s.setSubAgentEntries);

  // The transcript `openConversation` already fetched while switching here,
  // if any — read once, so the first paint already shows it.
  const [prefetched] = useState(() =>
    sessionId ? getPrefetchedConversationHistory(sessionId) : undefined,
  );
  // Began as a new thread: there's no history to load, then or after its
  // first message gives it an id (that message is already in `entries`).
  const [startedAsNewThread] = useState(sessionId === null);
  const [entries, setEntriesNow] = useState<PanelEntry[]>(() =>
    prefetched ? messagesToEntries(prefetched) : [],
  );
  // The stream's updates to `entries`, applied together once per frame (see
  // `lib/frameBatch.ts`) — one re-render per frame, not one per chunk.
  const pending = useRef<FrameBatcher<EntriesUpdate> | null>(null);
  // For everything outside the stream (`ChatPanel`'s optimistic user
  // message, `/clear`, …): applies the queued stream updates first, so an
  // update made after an event still lands after it.
  const setEntries = useCallback((update: PanelEntry[] | EntriesUpdate) => {
    pending.current?.flush();
    setEntriesNow(update);
  }, []);
  // Opened while a turn was running: the saved transcript it started from
  // was read before the `chat://` listeners below were registered, so any
  // chunk emitted in between never reached `entries` (switch away mid-reply,
  // come back, and the reply could stop at its first word). The turn's
  // `done` re-reads the transcript once, when the backend has written all of
  // it — see the `done` listener.
  const [openedMidTurn] = useState(
    () =>
      sessionId !== null &&
      !startedAsNewThread &&
      (queryClient.getQueryData<GeneratingState>(qk.generating(sessionId))
        ?.active ??
        false),
  );
  const resyncOnDone = useRef(openedMidTurn);
  // Until this is true an empty `entries` means "not loaded yet", not "no
  // messages" — `ChatEntryList` holds off on its empty state until then.
  const [historyLoaded, setHistoryLoaded] = useState(
    prefetched !== undefined || startedAsNewThread,
  );
  // Why the saved transcript couldn't be read, if it couldn't; the
  // transcript shows it with a Try again (`reloadHistory`).
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyAttempt, setHistoryAttempt] = useState(0);
  // Per session id: resolves once the `chat://{id}/...` listeners below are
  // registered with Tauri (`listening`), or the resolver for a
  // `whenListening` call made before they were (`waiting`).
  const listening = useRef(new Map<string, Promise<void>>());
  const waiting = useRef(new Map<string, () => void>());
  const [usage, setUsage] = useState<{
    prompt: number;
    completion: number;
    contextLength?: number;
  } | null>(null);
  const [sessionTitle, setSessionTitle] = useState<string | null>(null);
  const [systemPrompt, setSystemPrompt] = useState<string | null>(null);
  // Set when this ACP agent couldn't resume its previous session (its own
  // session store expired or was cleared) — distinct from `error` (plain
  // string banner) since this one offers a "start new" action rather than
  // just reporting failure. Cleared by `ChatPanel.tsx` right before it
  // retries the connection (see `Backend::warm`), so the banner drops
  // immediately rather than lingering until a second failure would
  // overwrite it.
  const [acpRestoreFailed, setAcpRestoreFailed] = useState<string | null>(null);
  // True when the currently-connected ACP agent has no way to pick up this
  // conversation's prior history — either it doesn't advertise `loadSession`
  // at all, or it's simply never handled this specific conversation before
  // (e.g. just switched to it from a different agent). Backend emits this on
  // every connect, true or false, so it self-corrects the moment a
  // reconnect (agent switch back, `/clear`, retry) lands on a connection
  // that *can* resume — see `chat://{sessionId}/acp_history_truncated`.
  const [acpHistoryTruncated, setAcpHistoryTruncated] = useState(false);
  // A pending Claude usage limit, pushed by the backend on
  // `chat://{sessionId}/rate_limit` (null when there's none) and read once on
  // mount — the backend records it from the prompt's error and owns the
  // auto-resume timer, so it survives tab switches and app restarts. Distinct
  // from `error` (plain banner) since it offers an auto-resume choice.
  const [rateLimit, setRateLimit] = useState<{
    message: string;
    kind: string | null;
    resetAt: number;
    armed: boolean;
  } | null>(null);

  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    api.getRateLimitResume(sessionId).then((pending) => {
      if (!cancelled) setRateLimit((prev) => prev ?? pending);
    });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `historyAttempt` is trigger-only — bumping it re-runs the load for the transcript's Try again
  useEffect(() => {
    if (!sessionId || startedAsNewThread) return;
    if (prefetched) {
      // Consumed — a later mount must read fresh, not this copy.
      forgetPrefetchedConversationHistory(sessionId);
      return;
    }
    let cancelled = false;
    setHistoryError(null);
    api
      .loadConversationHistory(sessionId)
      .then((messages) => {
        if (cancelled) return;
        const loaded = messagesToEntries(messages);
        if (loaded.length === 0) return;
        // Guards against clobbering a live event that already arrived while
        // this load was in flight (shouldn't happen in practice — nothing can
        // send a message before the UI has mounted — but it's a cheap check).
        setEntriesNow((prev) => (prev.length === 0 ? loaded : prev));
      })
      .catch((e: unknown) => {
        if (!cancelled) setHistoryError(String(e));
      })
      .finally(() => {
        if (!cancelled) setHistoryLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId, prefetched, startedAsNewThread, historyAttempt]);

  useEffect(() => {
    if (!sessionId) return;
    const unlistens: Promise<() => void>[] = [];
    const batch = createFrameBatcher<EntriesUpdate>((updates) =>
      setEntriesNow((prev) =>
        updates.reduce((acc, update) => update(acc), prev),
      ),
    );
    pending.current = batch;
    // Every event that changes `entries` goes through the batch, in order.
    const update = (fn: EntriesUpdate) => batch.push(fn);

    unlistens.push(
      listen<string | null>(`chat://${sessionId}/system_prompt`, (e) => {
        setSystemPrompt(e.payload);
      }),
    );
    // The four `chatEntries.ts` helpers below only know about the shared
    // `Entry` union, not this hook's local-only `"info"` entries (see
    // `LocalInfoEntry`) — but they treat whatever's already in `prev`
    // opaquely (only ever inspecting the *last* entry's `kind` to decide
    // whether to append or extend), so an `"info"` entry sitting in the
    // array is harmless: it just doesn't match `"thinking"`/`"text"`,
    // falling through to "append a new entry" exactly as any other
    // unrelated kind already would. The cast is safe on that basis, not a
    // real type hole.
    unlistens.push(
      listen<string>(`chat://${sessionId}/thinking`, (e) => {
        update(
          (prev) => appendThinking(prev as Entry[], e.payload) as PanelEntry[],
        );
      }),
    );
    unlistens.push(
      listen<string>(`chat://${sessionId}/chunk`, (e) => {
        update(
          (prev) => appendChunk(prev as Entry[], e.payload) as PanelEntry[],
        );
      }),
    );
    unlistens.push(
      listen(`chat://${sessionId}/message_break`, () => {
        update((prev) => breakMessage(prev as Entry[]) as PanelEntry[]);
      }),
    );
    unlistens.push(
      listen<string>(`chat://${sessionId}/status`, (e) => {
        update(
          (prev) => appendStatus(prev as Entry[], e.payload) as PanelEntry[],
        );
      }),
    );
    unlistens.push(
      listen<Attachment>(`chat://${sessionId}/attachment`, (e) => {
        update(
          (prev) =>
            appendAttachment(prev as Entry[], e.payload) as PanelEntry[],
        );
      }),
    );
    unlistens.push(
      listen<ToolCallPayload>(`chat://${sessionId}/tool_call`, (e) => {
        update(
          (prev) => appendToolCall(prev as Entry[], e.payload) as PanelEntry[],
        );
      }),
    );
    unlistens.push(
      listen<ToolResultPayload>(`chat://${sessionId}/tool_result`, (e) => {
        update(
          (prev) => applyToolResult(prev as Entry[], e.payload) as PanelEntry[],
        );
      }),
    );
    unlistens.push(
      listen<ToolCallArgsPayload>(`chat://${sessionId}/tool_call_args`, (e) => {
        update(
          (prev) => updateToolArgs(prev as Entry[], e.payload) as PanelEntry[],
        );
      }),
    );
    unlistens.push(
      listen<ToolCallTitlePayload>(
        `chat://${sessionId}/tool_call_title`,
        (e) => {
          update(
            (prev) =>
              updateToolTitle(prev as Entry[], e.payload) as PanelEntry[],
          );
        },
      ),
    );
    unlistens.push(
      listen<{
        promptTokens: number;
        completionTokens: number;
        contextLength?: number;
      }>(`chat://${sessionId}/usage`, (e) => {
        setUsage({
          prompt: e.payload.promptTokens,
          completion: e.payload.completionTokens,
          contextLength: e.payload.contextLength,
        });
      }),
    );
    // No `done` handler needed here for `sending` — that's derived from the
    // backend-driven `generating` global state instead (see `ChatPanel.tsx`),
    // which is cleared right alongside `done`/`error` in `run_with_cancellation`.
    // `done` only matters to a transcript opened mid-turn (`resyncOnDone`):
    // the backend has saved the whole turn by then, so the saved copy
    // replaces whatever the live stream missed before it was listened to.
    unlistens.push(
      listen(`chat://${sessionId}/done`, () => {
        if (!resyncOnDone.current) return;
        resyncOnDone.current = false;
        api
          .loadConversationHistory(sessionId)
          .then((messages) => {
            const saved = messagesToEntries(messages);
            if (saved.length > 0) update(() => saved);
          })
          .catch(() => {});
      }),
    );
    unlistens.push(
      listen<string>(`chat://${sessionId}/error`, (e) => {
        setError(e.payload);
      }),
    );
    unlistens.push(
      listen<typeof rateLimit>(`chat://${sessionId}/rate_limit`, (e) => {
        setRateLimit(e.payload);
      }),
    );
    // A prompt the backend sent on the user's behalf — the rate-limit
    // auto-resume (just its text) or a queued message (`chat/queue.rs`, with
    // its files). Typed messages are added optimistically by `ChatPanel`.
    unlistens.push(
      listen<string | { content: string; attachments: Attachment[] }>(
        `chat://${sessionId}/user_message`,
        (e) => {
          const { content, attachments = [] } =
            typeof e.payload === "string"
              ? { content: e.payload, attachments: [] }
              : e.payload;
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
      ),
    );
    // Another chat's message to this one (`board::messaging`): a turn
    // answering it follows on its own.
    unlistens.push(
      listen<{ from: string; content: string }>(
        `chat://${sessionId}/agent_message`,
        (e) => {
          update((prev) => [
            ...prev,
            {
              kind: "text",
              role: "user",
              content: e.payload.content,
              time: Date.now(),
              from: e.payload.from,
            },
          ]);
        },
      ),
    );
    // A note another chat left without starting a turn here.
    unlistens.push(
      listen<{
        from: string;
        content: string;
        notice: FollowNotice | null;
      }>(`chat://${sessionId}/board_note`, (e) => {
        update((prev) => [
          ...prev,
          {
            kind: "note",
            from: e.payload.from,
            content: e.payload.content,
            time: Date.now(),
            ...(e.payload.notice ? { notice: e.payload.notice } : {}),
          },
        ]);
      }),
    );
    unlistens.push(
      listen<string>(`chat://${sessionId}/acp_session_restore_failed`, (e) => {
        setAcpRestoreFailed(e.payload);
      }),
    );
    unlistens.push(
      listen<boolean>(`chat://${sessionId}/acp_history_truncated`, (e) => {
        setAcpHistoryTruncated(e.payload);
      }),
    );
    // A title the agent itself picked (ACP `session_info_update`).
    unlistens.push(
      listen<string | null>(`chat://${sessionId}/title`, (e) => {
        setSessionTitle(e.payload);
      }),
    );

    // A `spawn_sub_agent` tool call spawns an isolated sub-agent with its own
    // chat://{subSessionId}/... event stream, one per concurrently spawned
    // subtask (a single `spawn_sub_agent` call can request several).
    // Subscribe to each stream dynamically and fold its updates into that
    // subtask's own thread, nested under the parent tool call once expanded.
    unlistens.push(
      listen<SubtaskStartPayload>(`chat://${sessionId}/subtask_start`, (e) => {
        const { subSessionId, description, prompt } = e.payload;
        const callId = String(e.payload.callId);

        // The backend persists the prompt as the sub-agent's first user
        // message before it streams anything, but never emits it — seed it
        // here so the live thread matches what a reload from disk shows.
        // Also marks the thread as populated, so `SubAgentChatTab` doesn't
        // fetch from disk and clobber the live entries.
        const promptEntry: Entry = {
          kind: "text",
          role: "user",
          content: prompt,
          time: Date.now(),
        };
        update((prev) =>
          addSubtaskThread(prev, callId, subSessionId, description, [
            promptEntry,
          ]),
        );
        setSubAgentEntries(subSessionId, () => [promptEntry]);
        // Its status (running → done/error) isn't tracked here: the Sub
        // Agents list is a query (`useSubAgents`) refreshed by the global
        // `agent://lifecycle` event, which can't be missed the way a
        // per-sub-agent listener registered only after this event could.
        //
        // Its stream only feeds the store's `subAgentThreads` (itself
        // batched per frame — `store/subAgentSlice.ts`), never this
        // conversation's `entries`: the thread's row under the tool call
        // (`SubAgentThreads`) reads it from there, so a sub-agent's chunks
        // don't re-render the parent's whole transcript.
        const follow = <P>(
          event: string,
          apply: (prev: Entry[], payload: P) => Entry[],
        ) =>
          unlistens.push(
            listen<P>(`chat://${subSessionId}/${event}`, (ev) => {
              setSubAgentEntries(subSessionId, (prev) =>
                apply(prev, ev.payload),
              );
            }),
          );
        follow<string>("thinking", appendThinking);
        follow<string>("chunk", appendChunk);
        follow<ToolCallPayload>("tool_call", appendToolCall);
        follow<ToolResultPayload>("tool_result", applyToolResult);
        follow<ToolCallArgsPayload>("tool_call_args", updateToolArgs);
        follow<ToolCallTitlePayload>("tool_call_title", updateToolTitle);
        follow<string>("status", appendStatus);
        follow("message_break", breakMessage);
      }),
    );

    // Only the top-level listeners above — the per-sub-agent ones are added
    // later, from inside `subtask_start`.
    const ready = Promise.all(unlistens).then(() => {});
    listening.current.set(sessionId, ready);
    ready.then(() => {
      waiting.current.get(sessionId)?.();
      waiting.current.delete(sessionId);
    });

    return () => {
      // Whatever arrived since the last frame still belongs on screen.
      batch.flush();
      if (pending.current === batch) pending.current = null;
      listening.current.delete(sessionId);
      unlistens.forEach((u) => {
        u.then((f) => f());
      });
    };
  }, [sessionId, setSubAgentEntries, setError]);

  // Resolves once `id`'s listeners are registered — awaited by a new
  // thread's first send, made in the same tick its id is minted, before
  // this hook has even re-rendered with it. Without it, the first chunks of
  // the reply could be emitted before anything listens for them.
  function whenListening(id: string): Promise<void> {
    return (
      listening.current.get(id) ??
      new Promise((resolve) => waiting.current.set(id, resolve))
    );
  }

  return {
    entries,
    setEntries,
    historyLoaded,
    historyError,
    reloadHistory: () => {
      setHistoryLoaded(false);
      setHistoryAttempt((n) => n + 1);
    },
    usage,
    setUsage,
    sessionTitle,
    systemPrompt,
    acpRestoreFailed,
    clearAcpRestoreFailed: () => setAcpRestoreFailed(null),
    acpHistoryTruncated,
    claudeRateLimit: rateLimit,
    claudeAutoResumeArmed: rateLimit?.armed ?? false,
    armClaudeAutoResume: () =>
      sessionId ? api.armRateLimitResume(sessionId) : Promise.resolve(),
    dismissClaudeRateLimit: () =>
      sessionId ? api.dismissRateLimitResume(sessionId) : Promise.resolve(),
    whenListening,
  };
}
