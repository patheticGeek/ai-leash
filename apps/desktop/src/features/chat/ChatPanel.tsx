import { VStack } from "@astryxdesign/core/Stack";
import * as stylex from "@stylexjs/stylex";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { pickedMentionsIn } from "@/lib/mentions";
import { useConversations } from "../../data/conversations";
import { usePreference } from "../../data/preferences";
import { getChatsRoot } from "../../lib/chatsRoot";
import { useGenerating } from "../../lib/generatingQuery";
import { type Attachment, api } from "../../lib/tauriApi";
import { useAppStore } from "../../store";
import { UiSendContext } from "../../ui/uiBlockContext";
import {
  setChatStreamEntries,
  setChatStreamError,
  startNewThreadStream,
  whenChatStreamListening,
} from "./chatStreams";
import { chatWidthStyles } from "./chatWidth.stylex";
import ChatComposer from "./components/composer/ChatComposer";
import NewThreadHero from "./components/empty-states/NewThreadHero";
import StartsWithRow from "./components/empty-states/StartsWithRow";
import ChatEntryList from "./components/messages/ChatEntryList";
import QuoteSelection from "./components/messages/QuoteSelection";
import TakeOverDialog, { type TakeOverAsk } from "./components/TakeOverDialog";
import { COMPOSER_INSET_VAR } from "./composerInset";
import { useBackendWarmup } from "./hooks/useBackendWarmup";
import { useChatSession } from "./hooks/useChatSession";
import { useChatStream } from "./hooks/useChatStream";
import { useConversationTask } from "./hooks/useConversationTask";
import { useTurnDurations } from "./hooks/useTurnDurations";
import { availableCommands, SlashCommandsContext } from "./slashCommands";

const styles = stylex.create({
  // The floating composer is positioned against this, so it's as wide as
  // the panel, not whatever holds it.
  panel: { position: "relative", height: "100%" },
  // The new-thread landing scrolls if the window is too short for it.
  landing: { overflowY: "auto" },
  // The `ai-chat-landing` template's 720 column (`maxWidth` prop), centred
  // vertically — auto margins rather than `justify-content: center`, so a
  // column taller than the panel scrolls from its top instead of clipping.
  column: { width: "100%", marginBlock: "auto" },
  // Once the conversation has started the column wrapper drops out of
  // layout, leaving the transcript and composer stacked in `panel`.
  contents: { display: "contents" },
  transcript: {
    position: "relative",
    flex: 1,
    minHeight: 0,
    overflow: "hidden",
  },
});

// The composer's last measured height, carried across remounts (one per
// conversation switch — `TabContentHost`'s `viewEpoch` key) so the transcript's first
// paint already leaves the right room for it, instead of starting at 0 and
// shifting the messages once it's measured. One per composer size: the main
// chat and a side chat (`compact`) are on screen together with composers of
// different heights, and sharing one value let each set the other's room.
const lastComposerHeight = { regular: 0, compact: 0 };

export default function ChatPanel({
  sessionId,
  projectRoot,
  compact = false,
  showCheckout = true,
  sideChat = false,
  leading = null,
  emptyState = null,
}: {
  sessionId: string | null;
  // `null` for a chat with no project: it runs in the chats folder and has
  // no worktree/branch bar.
  projectRoot: string | null;
  // A slim chat for a narrow column — the board's project chat beside the
  // board: fills its column instead of a centered max width, with a flush
  // message box.
  compact?: boolean;
  // The worktree/branch bar under the message box. Off for the project
  // chat, which always works in the project's main checkout.
  showCheckout?: boolean;
  // A side chat (`SideChatTab`): its message box doesn't take the main
  // chat's focus shortcut.
  sideChat?: boolean;
  // Shown at the top of the transcript, where the system prompt line goes
  // (`ChatEntryList`'s `leading`).
  leading?: ReactNode;
  // An empty transcript's state, in place of the default one.
  emptyState?: ReactNode;
}) {
  const conversations = useConversations();
  const transcriptWidth = usePreference("transcriptWidth");
  const promoteDraft = useAppStore((s) => s.promoteDraft);
  const setDraftWorktree = useAppStore((s) => s.setDraftWorktree);
  const draftWorktree = useAppStore((s) => s.draft?.worktreePath ?? null);
  const setConversationTitle = useAppStore((s) => s.setConversationTitle);
  const clearSubAgentTasksForParent = useAppStore(
    (s) => s.clearSubAgentTasksForParent,
  );
  // No id yet: a new thread that has never had a message sent — the
  // centered layout below, rather than the normal bottom-pinned one. Flips
  // (without a remount — `TabContentHost` keys it on `viewEpoch`, not the id)
  // the instant `submitPrompt` calls `promoteDraft`.
  const isNewThread = sessionId === null;
  const conversation = conversations.find((c) => c.id === sessionId);
  // The worktree a new thread has picked via `CheckoutBar` (`null` is the
  // primary checkout), else the conversation's own — fixed for the rest of
  // its life once it has started.
  const worktreeCwd = isNewThread
    ? (draftWorktree ?? projectRoot ?? getChatsRoot())
    : (conversation?.worktreePath ?? projectRoot ?? getChatsRoot());

  // Backend-driven, independent of this component's mount lifecycle (see
  // `run_with_cancellation` in chat.rs and `useGeneratingListener`'s
  // always-mounted top-level subscriber) — this is what lets `sending` come
  // back correctly true if you switch back to a project whose turn kept
  // running while you were looking at a different one. Excludes
  // *autonomous* turns (the model reacting to a finished background
  // sub-agent) — the user isn't waiting on those, so they shouldn't show
  // the Stop button or block a new send.
  const generatingState = useGenerating(sessionId ?? "");
  const generating = generatingState.active && !generatingState.autonomous;

  const [newThreadPrefill, setNewThreadPrefill] = useState<{
    text: string;
  } | null>(null);
  // Transcript text the user quoted (`QuoteSelection`), for the composer to
  // put in at its caret (a new object each time).
  const [quote, setQuote] = useState<{ text: string } | null>(null);
  const quoteInSideChat = useAppStore((s) => s.quoteInSideChat);
  // A side chat: text quoted into it from its main chat's transcript (the
  // Side chat button), waiting in the store until this panel is up to take it.
  const sideChatQuote = useAppStore((s) =>
    sideChat && sessionId ? s.sideChatQuotes[sessionId] : undefined,
  );
  const clearSideChatQuote = useAppStore((s) => s.clearSideChatQuote);
  useEffect(() => {
    if (!sideChatQuote || !sessionId) return;
    setQuote(sideChatQuote);
    clearSideChatQuote(sessionId);
  }, [sideChatQuote, sessionId, clearSideChatQuote]);
  // The composer floats over the bottom of the transcript; this is how much
  // room the transcript leaves for it (see `ChatComposer`'s `onHeightChange`).
  // Set straight on the transcript's element as `COMPOSER_INSET_VAR`, which
  // `ChatEntryList` reads, not kept as state: the composer resizes as you
  // type, and each change re-rendered the whole transcript.
  const transcriptRef = useRef<HTMLDivElement>(null);
  const composerKind = compact ? "compact" : "regular";
  // This panel's own composer height, re-applied after every render (a
  // re-mounted transcript element starts without the variable).
  const composerHeight = useRef(lastComposerHeight[composerKind]);
  const setComposerHeight = useCallback(
    (height: number) => {
      composerHeight.current = height;
      lastComposerHeight[composerKind] = height;
      transcriptRef.current?.style.setProperty(
        COMPOSER_INSET_VAR,
        `${height}px`,
      );
    },
    [composerKind],
  );
  // The first paint leaves room for the last measured composer, before this
  // one measures itself.
  useLayoutEffect(() => {
    transcriptRef.current?.style.setProperty(
      COMPOSER_INSET_VAR,
      `${composerHeight.current}px`,
    );
  });
  // Initialized from the global (backend-driven) state so a session that's
  // already generating shows correctly on first paint, not just after the
  // sync effect below runs. `submitPrompt`/`retry`/`stop` still set this
  // directly too, for instant feedback ahead of the round-trip.
  const [sending, setSending] = useState(generating);
  useEffect(() => {
    setSending(generating);
  }, [generating]);

  const {
    entries,
    setEntries,
    historyLoaded,
    historyError,
    reloadHistory,
    usage,
    setUsage,
    systemPrompt,
    error: streamError,
    acpRestoreFailed,
    clearAcpRestoreFailed,
    acpHistoryTruncated,
    claudeRateLimit,
    claudeAutoResumeArmed,
    armClaudeAutoResume,
    dismissClaudeRateLimit,
    turnEndedAt,
  } = useChatStream(sessionId);
  // The error banner is the stream's (`chatStreams.ts`), so one that lands
  // while the chat is hidden is still there when it's shown — but a new
  // thread has no stream yet, so its errors stay here until it has an id.
  const [draftError, setDraftError] = useState<string | null>(null);
  const chatError = sessionId ? streamError : draftError;
  const setChatError = useCallback(
    (message: string | null) =>
      sessionId
        ? setChatStreamError(sessionId, message)
        : setDraftError(message),
    [sessionId],
  );

  const session = useChatSession(sessionId, setChatError);
  const { backend, backendConfig } = session;

  const { reconnect } = useBackendWarmup(sessionId, backend);
  // This chat's commands, so its sent messages that ran one show it
  // highlighted (`SlashCommandsContext`).
  const slashCommands = availableCommands(
    backend.caps.compaction,
    session.agentCommands,
  );
  const retryAcpSession = () => {
    clearAcpRestoreFailed();
    reconnect();
  };

  const turnDurations = useTurnDurations(
    entries,
    sending,
    generatingState.startedAtMs,
    turnEndedAt,
  );
  const replyStartedAt = sending ? generatingState.startedAtMs : null;

  // "/clear" and "/compact" — the composer decided the user typed one (and
  // that it's allowed right now); this is what they do to the conversation.
  async function runCommand(name: string) {
    // A new thread has nothing to clear or compact.
    if (!sessionId) return;
    if (name === "clear") {
      setChatError(null);
      try {
        await api.clearConversation(sessionId);
        setEntries([]);
        setUsage(null);
        // The backend also deletes any sub-agent this conversation spawned
        // (see `db::clear_conversation`) — drop them from local state too,
        // so the Sub Agents sidebar and any open sub-agent tab don't keep
        // pointing at now-deleted rows.
        clearSubAgentTasksForParent(sessionId);
        // The conversation stays listed, but the backend reset its title
        // (`db::clear_conversation`) so the next message derives a new one —
        // clear the cached copy now rather than waiting for the refetch.
        setConversationTitle(sessionId, null);
        if (backend.caps.warmup) {
          // The backend just dropped its connection (see
          // `chat::clear_conversation`); reconnect now rather than on the
          // next send, so the picker's options come back straight away.
          reconnect();
        }
      } catch (e) {
        setChatError(String(e));
      }
      return;
    }
    if (name === "compact") {
      if (!backend.caps.compaction || !backend.ready) return;
      setChatError(null);
      setSending(true);
      try {
        const summary = await backend.compact(sessionId);
        setEntries([
          {
            kind: "info",
            content: `Conversation compacted:\n\n${summary}`,
            time: Date.now(),
          },
        ]);
        setUsage(null);
      } catch (e) {
        setChatError(String(e));
      }
      // Not a `finally`: the React Compiler can't compile one yet, and the
      // `catch` above already swallows every error.
      setSending(false);
    }
  }

  // Runs `command` as a shell command right away (no permission prompt:
  // typing "!<command>" *is* the approval) and the result lands in the
  // transcript as a tool call, just with its own backend round trip instead
  // of being purely client-side (see `run_shell_command` in `tools.rs` for
  // why: it still needs to persist a real tool-call/result pair so this
  // survives a reload).
  async function runShellEscape(command: string) {
    setChatError(null);
    // In a new thread this is its first message too.
    const id = sessionId ?? (await startConversation());
    if (!id) return;
    setSending(true);
    try {
      await api.runShellCommand(id, command);
    } catch (e) {
      setChatStreamError(id, String(e));
    }
    setSending(false);
  }

  // The actual "push a user turn and hand it to whichever backend is
  // active" round trip — shared by the composer's send path and message
  // queue. The guards about whether the *user* is allowed to
  // send right now live in the composer, not here.
  async function submitPrompt(
    text: string,
    takeOver: boolean,
    attachments: Attachment[] = [],
  ) {
    // Also covers a queued message delivered after its backend was turned
    // off — the composer's own `backend.ready` check only gates typed sends.
    if (!backend.ready) return;
    setChatError(null);
    const id = sessionId ?? (await startConversation(text, attachments));
    if (!id) return;
    if (sessionId) {
      setEntries((prev) => [
        ...prev,
        {
          kind: "text",
          role: "user",
          content: text,
          time: Date.now(),
          mentions: pickedMentionsIn(text),
          ...(attachments.length > 0 ? { attachments } : {}),
        },
      ]);
      setSending(true);
    }
    try {
      await backend.send(id, text, attachments, takeOver);
      const title = await api.getConversationTitle(id);
      setConversationTitle(id, title);
    } catch (e) {
      setChatStreamError(id, String(e));
      setSending(false);
    }
  }

  // A new thread's first message: this is where it gets an id and becomes a
  // real conversation (`promoteDraft`), with the checkout it picked locked
  // in on the backend before anything can run in it. `text` (a prompt, not
  // a shell escape) shows straight away while that happens. Resolves to the
  // new id once its stream listeners are up, or null if that failed.
  async function startConversation(
    text?: string,
    attachments: Attachment[] = [],
  ): Promise<string | null> {
    const cwd = worktreeCwd;
    const id = promoteDraft();
    if (!id) return null;
    // Its stream starts from what's on screen — no history to load. From
    // here on its errors go to that stream (`setChatStreamError(id, …)`):
    // this closure's `sessionId` is still null.
    startNewThreadStream(id);
    if (text !== undefined) {
      setChatStreamEntries(id, (prev) => [
        ...prev,
        {
          kind: "text",
          role: "user",
          content: text,
          time: Date.now(),
          mentions: pickedMentionsIn(text),
          ...(attachments.length > 0 ? { attachments } : {}),
        },
      ]);
      setSending(true);
    }
    try {
      await api.setConversationRoot(id, projectRoot, cwd);
      await whenChatStreamListening(id);
      return id;
    } catch (e) {
      setChatStreamError(id, String(e));
      setSending(false);
      return null;
    }
  }

  // A task chat the project chat follows asks before the user's send or
  // Stop takes it over (`TakeOverDialog`); `takeOverAsk.answer` settles
  // the send's or stop's promise with the choice, or null for Cancel.
  const task = useConversationTask(sessionId);
  const followedTask = task?.engagedWithProject ? task : undefined;
  const [takeOverAsk, setTakeOverAsk] = useState<{
    ask: TakeOverAsk;
    answer: (takeOver: boolean | null) => void;
  } | null>(null);
  function askTakeOver(ask: TakeOverAsk): Promise<boolean | null> {
    if (!followedTask) return Promise.resolve(false);
    return new Promise((resolve) =>
      setTakeOverAsk({
        ask,
        answer: (takeOver) => {
          setTakeOverAsk(null);
          resolve(takeOver);
        },
      }),
    );
  }

  async function stop(): Promise<boolean> {
    if (!sessionId) return true;
    const takeOver = await askTakeOver("stop");
    if (takeOver === null) return false;
    await api.cancelPrompt(sessionId, takeOver);
    setSending(false);
    return true;
  }

  // A `choices` option in a ```ui block (`ui/UiBlock.tsx`) sends its
  // message as the user's next turn — through the same take-over ask a typed
  // send gets. Withheld (options disabled) while a reply is running.
  async function sendChoice(message: string) {
    const takeOver = await askTakeOver("send");
    if (takeOver === null) return;
    await submitPrompt(message, takeOver);
  }
  const uiSend = sending || !backend.ready ? null : sendChoice;

  async function retry() {
    if (!sessionId || sending || !backend.caps.retry || !backend.ready) return;
    setChatError(null);
    setEntries((prev) => {
      for (let idx = prev.length - 1; idx >= 0; idx--) {
        const e = prev[idx];
        if (e.kind === "text" && e.role === "user") {
          return prev.slice(0, idx + 1);
        }
      }
      return prev;
    });
    setSending(true);
    try {
      await backend.retry(sessionId);
    } catch (e) {
      setChatError(String(e));
      setSending(false);
    }
  }

  // The composer sits at the same place in the tree in both layouts (the
  // column below is `display: contents` once the conversation has started),
  // so it isn't remounted — and its draft/queue state isn't lost — when the
  // first message flips this from the centered "new thread" layout to the
  // bottom-pinned one.
  return (
    <VStack
      padding={isNewThread ? 6 : undefined}
      hAlign={isNewThread ? "center" : undefined}
      xstyle={[styles.panel, isNewThread && styles.landing]}
    >
      <VStack
        gap={isNewThread ? 8 : undefined}
        maxWidth={
          isNewThread && (compact || transcriptWidth === "default")
            ? 720
            : undefined
        }
        xstyle={[
          isNewThread ? styles.column : styles.contents,
          isNewThread &&
            !compact &&
            transcriptWidth !== "default" &&
            chatWidthStyles[transcriptWidth],
        ]}
      >
        {isNewThread ? (
          <NewThreadHero
            projectRoot={projectRoot}
            onPrefill={(text) => setNewThreadPrefill({ text })}
          />
        ) : (
          <VStack ref={transcriptRef} xstyle={styles.transcript}>
            <UiSendContext.Provider value={uiSend}>
              <SlashCommandsContext.Provider value={slashCommands}>
                <ChatEntryList
                  cacheKey={sessionId ?? undefined}
                  entries={entries}
                  leading={leading}
                  emptyState={emptyState}
                  systemPrompt={systemPrompt}
                  historyLoaded={historyLoaded}
                  historyError={historyError}
                  onReloadHistory={reloadHistory}
                  sending={sending}
                  allowRetry={backend.caps.retry}
                  turnDurations={turnDurations}
                  replyStartedAt={replyStartedAt}
                  onRetry={retry}
                  isCompact={compact}
                />
              </SlashCommandsContext.Provider>
            </UiSendContext.Provider>
            <QuoteSelection
              root={transcriptRef}
              onQuote={(text) => setQuote({ text })}
              // A side chat can't open side chats of its own.
              onSideChat={sideChat ? undefined : quoteInSideChat}
            />
          </VStack>
        )}
        <ChatComposer
          sessionId={sessionId}
          floating={!isNewThread}
          session={session}
          sending={sending}
          usage={usage}
          notices={{
            chatError,
            onDismissChatError: () => setChatError(null),
            onContinue:
              !sending &&
              backend.ready &&
              backendConfig?.kind !== "acp" &&
              /^Stopped after \d+ agent iterations without finishing\. Send Continue to keep going\.$/.test(
                chatError ?? "",
              )
                ? () => void sendChoice("Continue.")
                : undefined,
            acpRestoreFailed,
            onRetryAcpSession: retryAcpSession,
            acpHistoryTruncated,
            acpAgentLabel: backendConfig?.label ?? null,
          }}
          claudeRateLimit={{
            rateLimit: claudeRateLimit,
            autoResumeArmed: claudeAutoResumeArmed,
            onArmAutoResume: armClaudeAutoResume,
            onDismiss: dismissClaudeRateLimit,
          }}
          compact={compact}
          showCheckout={showCheckout && projectRoot !== null}
          takesFocusRequests={!sideChat}
          checkout={{
            projectRoot: projectRoot ?? worktreeCwd,
            cwd: worktreeCwd,
            editable: isNewThread,
            // Only reachable while `editable` (a new thread) — the worktree
            // is fixed for the rest of the conversation's life once it's
            // started (see `CheckoutBarProps.editable`'s doc comment).
            // Nothing has connected yet, so there's nothing to redo.
            onWorktreeSelected: setDraftWorktree,
          }}
          onSubmit={submitPrompt}
          onAskTakeOver={() => askTakeOver("send")}
          onTakeOver={async () => {
            if (sessionId) await api.takeOverTask(sessionId);
          }}
          onRunShell={runShellEscape}
          onCommand={runCommand}
          onStop={stop}
          onError={setChatError}
          onHeightChange={setComposerHeight}
          prefill={isNewThread ? newThreadPrefill : null}
          quote={quote}
          onQuoteInserted={() => setQuote(null)}
        />
        {/* Always mounted, so a pending ask can't be left unanswered. */}
        <TakeOverDialog
          ask={takeOverAsk?.ask ?? null}
          taskNumber={task?.number ?? 0}
          onChoose={(takeOver) => takeOverAsk?.answer(takeOver)}
          onCancel={() => takeOverAsk?.answer(null)}
        />
        {isNewThread && (
          <StartsWithRow
            checkoutPath={projectRoot === null ? null : worktreeCwd}
            acpAgentLabel={
              backendConfig?.kind === "acp" ? backendConfig.label : null
            }
          />
        )}
      </VStack>
    </VStack>
  );
}
