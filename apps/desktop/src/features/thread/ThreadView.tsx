import {
  availableCommands,
  pickedMentionsIn,
  pickedThreadsIn,
} from "@ai-leash/core/text";
import type { Attachment } from "@ai-leash/core/types";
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
import { usePreference } from "../../data/preferences";
import { useThreads } from "../../data/threads";
import { useGenerating } from "../../lib/generatingQuery";
import { api } from "../../lib/tauriApi";
import { getThreadsRoot } from "../../lib/threadsRoot";
import { useAppStore } from "../../store";
import { UiSendContext } from "../../ui/uiBlockContext";
import ThreadComposer from "./components/composer/ThreadComposer";
import NewThreadHero from "./components/empty-states/NewThreadHero";
import StartsWithRow from "./components/empty-states/StartsWithRow";
import QuoteSelection from "./components/messages/QuoteSelection";
import ThreadEntryList from "./components/messages/ThreadEntryList";
import { COMPOSER_INSET_VAR } from "./composerInset";
import { useBackendWarmup } from "./hooks/useBackendWarmup";
import { useThread } from "./hooks/useThread";
import { TranscriptProjectContext } from "./hooks/useThreadSource";
import { useThreadStream } from "./hooks/useThreadStream";
import { useTurnDurations } from "./hooks/useTurnDurations";
import { SlashCommandsContext } from "./slashCommandsContext";
import {
  setThreadStreamEntries,
  setThreadStreamError,
  startNewThreadStream,
  whenThreadStreamListening,
} from "./threadStreams";
import { threadWidthStyles } from "./threadWidth.stylex";

const styles = stylex.create({
  // The floating composer is positioned against this, so it's as wide as
  // the panel, not whatever holds it.
  panel: { position: "relative", height: "100%" },
  // The new-thread landing scrolls if the window is too short for it.
  landing: { overflowY: "auto" },
  // The `ai-thread-landing` template's 720 column (`maxWidth` prop), centred
  // vertically — auto margins rather than `justify-content: center`, so a
  // column taller than the panel scrolls from its top instead of clipping.
  column: { width: "100%", marginBlock: "auto" },
  // Once the thread has started the column wrapper drops out of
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
// thread switch — `TabContentHost`'s `viewEpoch` key) so the transcript's first
// paint already leaves the right room for it, instead of starting at 0 and
// shifting the messages once it's measured. One per composer size: the main
// thread and a side thread (`compact`) are on screen together with composers of
// different heights, and sharing one value let each set the other's room.
const lastComposerHeight = { regular: 0, compact: 0 };

export default function ThreadView({
  threadId,
  projectRoot,
  compact = false,
  showCheckout = true,
  sideThread = false,
  leading = null,
  emptyState = null,
}: {
  threadId: string | null;
  // `null` for a thread with no project: it runs in the threads folder and has
  // no worktree/branch bar.
  projectRoot: string | null;
  // A slim thread for a narrow column — the board's project thread beside the
  // board: fills its column instead of a centered max width, with a flush
  // message box.
  compact?: boolean;
  // The worktree/branch bar under the message box. Off for the project
  // thread, which always works in the project's main checkout.
  showCheckout?: boolean;
  // A side thread (`SideThreadTab`): its message box doesn't take the main
  // thread's focus shortcut.
  sideThread?: boolean;
  // Shown at the top of the transcript, where the system prompt line goes
  // (`ThreadEntryList`'s `leading`).
  leading?: ReactNode;
  // An empty transcript's state, in place of the default one.
  emptyState?: ReactNode;
}) {
  const threads = useThreads();
  const transcriptWidth = usePreference("transcriptWidth");
  // At SM and MD a new thread keeps its 720 px landing column; wider
  // widths widen it to match.
  const isNarrowWidth = transcriptWidth === "sm" || transcriptWidth === "md";
  const promoteDraft = useAppStore((s) => s.promoteDraft);
  const setDraftWorktree = useAppStore((s) => s.setDraftWorktree);
  const draftWorktree = useAppStore((s) => s.draft?.worktreePath ?? null);
  const setThreadTitle = useAppStore((s) => s.setThreadTitle);
  const clearSubAgentJobsForOwner = useAppStore(
    (s) => s.clearSubAgentJobsForOwner,
  );
  // No id yet: a new thread that has never had a message sent — the
  // centered layout below, rather than the normal bottom-pinned one. Flips
  // (without a remount — `TabContentHost` keys it on `viewEpoch`, not the id)
  // the instant `submitPrompt` calls `promoteDraft`.
  const isNewThread = threadId === null;
  const thread = threads.find((c) => c.id === threadId);
  // The worktree a new thread has picked via `CheckoutBar` (`null` is the
  // primary checkout), else the thread's own — fixed for the rest of
  // its life once it has started.
  const worktreeCwd = isNewThread
    ? (draftWorktree ?? projectRoot ?? getThreadsRoot())
    : (thread?.worktreePath ?? projectRoot ?? getThreadsRoot());

  // Backend-driven, independent of this component's mount lifecycle (see
  // `run_with_cancellation` in thread.rs and `useGeneratingListener`'s
  // always-mounted top-level subscriber) — this is what lets `sending` come
  // back correctly true if you switch back to a project whose turn kept
  // running while you were looking at a different one. Excludes
  // *autonomous* turns (the model reacting to a finished background
  // sub-agent) — the user isn't waiting on those, so they shouldn't show
  // the Stop button or block a new send.
  const generatingState = useGenerating(threadId ?? "");
  const generating = generatingState.active && !generatingState.autonomous;

  const [newThreadPrefill, setNewThreadPrefill] = useState<{
    text: string;
  } | null>(null);
  // Transcript text the user quoted (`QuoteSelection`), for the composer to
  // put in at its caret (a new object each time).
  const [quote, setQuote] = useState<{ text: string } | null>(null);
  const quoteInSideThread = useAppStore((s) => s.quoteInSideThread);
  // A side thread: text quoted into it from its main thread's transcript (the
  // Side thread button), waiting in the store until this panel is up to take it.
  const sideThreadQuote = useAppStore((s) =>
    sideThread && threadId ? s.sideThreadQuotes[threadId] : undefined,
  );
  const clearSideThreadQuote = useAppStore((s) => s.clearSideThreadQuote);
  useEffect(() => {
    if (!sideThreadQuote || !threadId) return;
    setQuote(sideThreadQuote);
    clearSideThreadQuote(threadId);
  }, [sideThreadQuote, threadId, clearSideThreadQuote]);
  // The composer floats over the bottom of the transcript; this is how much
  // room the transcript leaves for it (see `ThreadComposer`'s `onHeightChange`).
  // Set straight on the transcript's element as `COMPOSER_INSET_VAR`, which
  // `ThreadEntryList` reads, not kept as state: the composer resizes as you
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
  // Initialized from the global (backend-driven) state so a thread that's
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
    rateLimit,
    autoResumeArmed,
    armAutoResume,
    dismissRateLimit,
    turnEndedAt,
  } = useThreadStream(threadId);
  // The error banner is the stream's (`threadStreams.ts`), so one that lands
  // while the thread is hidden is still there when it's shown — but a new
  // thread has no stream yet, so its errors stay here until it has an id.
  const [draftError, setDraftError] = useState<string | null>(null);
  const threadError = threadId ? streamError : draftError;
  const setThreadError = useCallback(
    (message: string | null) =>
      threadId
        ? setThreadStreamError(threadId, message)
        : setDraftError(message),
    [threadId],
  );

  const session = useThread(threadId, setThreadError);
  const { backend, backendConfig } = session;

  const { reconnect } = useBackendWarmup(threadId, backend);
  // This thread's commands, so its sent messages that ran one show it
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
    generatingState.lastStartedAtMs,
  );
  const replyStartedAt = sending ? generatingState.startedAtMs : null;

  // "/clear" and "/compact" — the composer decided the user typed one (and
  // that it's allowed right now); this is what they do to the thread.
  async function runCommand(name: string) {
    // A new thread has nothing to clear or compact.
    if (!threadId) return;
    if (name === "clear") {
      setThreadError(null);
      try {
        await api.clearThread(threadId);
        setEntries([]);
        setUsage(null);
        // The backend also deletes any sub-agent this thread spawned
        // (see `db::clear_thread`) — drop them from local state too,
        // so the Sub-agents nav panel and any open sub-agent tab don't keep
        // pointing at now-deleted rows.
        clearSubAgentJobsForOwner(threadId);
        // The thread stays listed, but the backend reset its title
        // (`db::clear_thread`) so the next message derives a new one —
        // clear the cached copy now rather than waiting for the refetch.
        setThreadTitle(threadId, null);
        if (backend.caps.warmup) {
          // The backend just dropped its connection (see
          // `thread::clear_thread`); reconnect now rather than on the
          // next send, so the picker's options come back straight away.
          reconnect();
        }
      } catch (e) {
        setThreadError(String(e));
      }
      return;
    }
    if (name === "compact") {
      if (!backend.caps.compaction || !backend.ready) return;
      setThreadError(null);
      setSending(true);
      try {
        const summary = await backend.compact(threadId);
        // What the backend left on disk (`thread::compact`): one compaction
        // row holding the summary (the divider shows no Show for an empty
        // one).
        setEntries([{ kind: "compaction", summary, time: Date.now() }]);
        setUsage(null);
      } catch (e) {
        setThreadError(String(e));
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
    setThreadError(null);
    // In a new thread this is its first message too.
    const id = threadId ?? (await startThread());
    if (!id) return;
    setSending(true);
    try {
      await api.runShellCommand(id, command);
    } catch (e) {
      setThreadStreamError(id, String(e));
    }
    setSending(false);
  }

  // The actual "push a user turn and hand it to whichever backend is
  // active" round trip — shared by the composer's send path and message
  // queue. The guards about whether the *user* is allowed to
  // send right now live in the composer, not here.
  async function submitPrompt(text: string, attachments: Attachment[] = []) {
    // Also covers a queued message delivered after its backend was turned
    // off — the composer's own `backend.ready` check only gates typed sends.
    if (!backend.ready) return;
    setThreadError(null);
    const id = threadId ?? (await startThread(text, attachments));
    if (!id) return;
    if (threadId) {
      setEntries((prev) => [
        ...prev,
        {
          kind: "text",
          role: "user",
          content: text,
          time: Date.now(),
          mentions: pickedMentionsIn(text),
          threads: pickedThreadsIn(text),
          ...(attachments.length > 0 ? { attachments } : {}),
        },
      ]);
      setSending(true);
    }
    try {
      await backend.send(id, text, attachments);
      const title = await api.getThreadTitle(id);
      setThreadTitle(id, title);
    } catch (e) {
      setThreadStreamError(id, String(e));
      setSending(false);
    }
  }

  // A new thread's first message: this is where it gets an id and becomes a
  // real thread (`promoteDraft`), with the checkout it picked locked
  // in on the backend before anything can run in it. `text` (a prompt, not
  // a shell escape) shows straight away while that happens. Resolves to the
  // new id once its stream listeners are up, or null if that failed.
  async function startThread(
    text?: string,
    attachments: Attachment[] = [],
  ): Promise<string | null> {
    const cwd = worktreeCwd;
    const id = promoteDraft();
    if (!id) return null;
    // Its stream starts from what's on screen — no history to load. From
    // here on its errors go to that stream (`setThreadStreamError(id, …)`):
    // this closure's `threadId` is still null.
    startNewThreadStream(id);
    if (text !== undefined) {
      setThreadStreamEntries(id, (prev) => [
        ...prev,
        {
          kind: "text",
          role: "user",
          content: text,
          time: Date.now(),
          mentions: pickedMentionsIn(text),
          threads: pickedThreadsIn(text),
          ...(attachments.length > 0 ? { attachments } : {}),
        },
      ]);
      setSending(true);
    }
    try {
      await api.setThreadRoot(id, projectRoot, cwd);
      await whenThreadStreamListening(id);
      return id;
    } catch (e) {
      setThreadStreamError(id, String(e));
      setSending(false);
      return null;
    }
  }

  async function stop(): Promise<boolean> {
    if (!threadId) return true;
    await api.cancelPrompt(threadId);
    setSending(false);
    return true;
  }

  // A `choices` option in a ```ui block (`ui/UiBlock.tsx`) sends its
  // message as the user's next turn. Withheld (options disabled) while a
  // reply is running.
  const uiSend =
    sending || !backend.ready
      ? null
      : (message: string) => submitPrompt(message);

  async function retry() {
    if (!threadId || sending || !backend.caps.retry || !backend.ready) return;
    setThreadError(null);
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
      await backend.retry(threadId);
    } catch (e) {
      setThreadError(String(e));
      setSending(false);
    }
  }

  // The composer sits at the same place in the tree in both layouts (the
  // column below is `display: contents` once the thread has started),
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
        maxWidth={isNewThread && (compact || isNarrowWidth) ? 720 : undefined}
        xstyle={[
          isNewThread ? styles.column : styles.contents,
          isNewThread &&
            !compact &&
            !isNarrowWidth &&
            threadWidthStyles[transcriptWidth],
        ]}
      >
        {isNewThread ? (
          <NewThreadHero
            projectRoot={projectRoot}
            onPrefill={(text) => setNewThreadPrefill({ text })}
          />
        ) : (
          <VStack ref={transcriptRef} xstyle={styles.transcript}>
            <TranscriptProjectContext.Provider value={projectRoot}>
              <UiSendContext.Provider value={uiSend}>
                <SlashCommandsContext.Provider value={slashCommands}>
                  <ThreadEntryList
                    cacheKey={threadId ?? undefined}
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
            </TranscriptProjectContext.Provider>
            <QuoteSelection
              root={transcriptRef}
              onQuote={(text) => setQuote({ text })}
              // A side thread can't open side threads of its own.
              onSideThread={sideThread ? undefined : quoteInSideThread}
            />
          </VStack>
        )}
        <ThreadComposer
          threadId={threadId}
          floating={!isNewThread}
          session={session}
          sending={sending}
          usage={usage}
          notices={{
            threadError,
            onDismissThreadError: () => setThreadError(null),
            onContinue:
              !sending &&
              backend.ready &&
              backendConfig?.kind !== "acp" &&
              /^Stopped after \d+ agent iterations without finishing\. Send Continue to keep going\.$/.test(
                threadError ?? "",
              )
                ? () => void submitPrompt("Continue.")
                : undefined,
            acpRestoreFailed,
            onRetryAcpSession: retryAcpSession,
            acpHistoryTruncated,
            acpAgentLabel: backendConfig?.label ?? null,
          }}
          rateLimit={{
            rateLimit,
            autoResumeArmed: autoResumeArmed,
            onArmAutoResume: armAutoResume,
            onDismiss: dismissRateLimit,
          }}
          compact={compact}
          showCheckout={showCheckout && projectRoot !== null}
          takesFocusRequests={!sideThread}
          checkout={{
            projectRoot: projectRoot ?? worktreeCwd,
            cwd: worktreeCwd,
            editable: isNewThread,
            // Only reachable while `editable` (a new thread) — the worktree
            // is fixed for the rest of the thread's life once it's
            // started (see `CheckoutBarProps.editable`'s doc comment).
            // Nothing has connected yet, so there's nothing to redo.
            onWorktreeSelected: setDraftWorktree,
          }}
          onSubmit={submitPrompt}
          onRunShell={runShellEscape}
          onCommand={runCommand}
          onStop={stop}
          onError={setThreadError}
          onHeightChange={setComposerHeight}
          prefill={isNewThread ? newThreadPrefill : null}
          quote={quote}
          onQuoteInserted={() => setQuote(null)}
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
