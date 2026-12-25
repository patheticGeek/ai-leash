import { availableCommands } from "@ai-leash/core/text";
import {
  isTurnRunning,
  type PendingMessage,
  turnMark,
} from "@ai-leash/core/transcript";
import type { Attachment } from "@ai-leash/core/types";
import { UiSendContext } from "@ai-leash/ui/primitives";
import {
  type ErrorNotice,
  ThreadPanel,
  useComposerInset,
} from "@ai-leash/ui/thread";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { usePreference } from "../../data/preferences";
import {
  addPendingMessage,
  dismissThreadErrors,
  ownError,
  setThreadStreamError,
  startNewThreadStream,
} from "../../data/threadStreams";
import { useThreads } from "../../data/threads";
import { api } from "../../lib/tauriApi";
import { getThreadsRoot } from "../../lib/threadsRoot";
import { useAppStore } from "../../store";
import NewThreadHero from "./containers/NewThreadHero";
import QuoteSelection from "./containers/QuoteSelection";
import StartsWithRow from "./containers/StartsWithRow";
import ThreadComposer from "./containers/ThreadComposer";
import ThreadTranscript from "./containers/ThreadTranscript";
import { useBackendWarmup } from "./hooks/useBackendWarmup";
import { useThread } from "./hooks/useThread";
import { TranscriptProjectContext } from "./hooks/useThreadSource";
import { useThreadStream } from "./hooks/useThreadStream";

// A thread: its stream, its session, and what a send, a stop and a local
// command do to it. `ThreadPanel` lays it out.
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
  // (`ThreadTranscript`'s `leading`).
  leading?: ReactNode;
  // An empty transcript's state, in place of the default one.
  emptyState?: ReactNode;
}) {
  const threads = useThreads();
  const transcriptWidth = usePreference("transcriptWidth");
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

  const stream = useThreadStream(threadId);
  const { entries, info } = stream;
  // Excludes *autonomous* turns (the model reacting to a finished background
  // sub-agent) — the user isn't waiting on those, so they shouldn't show
  // the Stop button or block a new send.
  const generating = isTurnRunning(stream) && !info.isAutonomous;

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
  // The composer floats over the bottom of the transcript, which leaves this
  // much room for it.
  const { transcriptRef, onComposerHeight } = useComposerInset(compact);
  // The host says whether a turn runs; `submitPrompt`/`retry`/`stop` set this
  // directly too, for instant feedback ahead of the round-trip. That holds
  // until the host says what came of it.
  const [sending, setSending] = useState(generating);
  const mark = turnMark(stream);
  const [lastMark, setLastMark] = useState(mark);
  if (mark !== lastMark) {
    setLastMark(mark);
    setSending(generating);
  }

  // The error banners are the stream's (`threadStreams.ts`), so one that lands
  // while the thread is hidden is still there when it's shown — but a new
  // thread has no stream yet, so its errors stay here until it has an id.
  const [draftError, setDraftError] = useState<ErrorNotice | null>(null);
  const draftErrors = draftError ? [draftError] : [];
  const errors = threadId ? stream.errors : draftErrors;
  const setThreadError = useCallback(
    (message: string | null) =>
      threadId
        ? setThreadStreamError(threadId, message)
        : setDraftError(message === null ? null : ownError(message)),
    [threadId],
  );
  // One of them, or all.
  function clearErrors(id?: string) {
    if (threadId) dismissThreadErrors(threadId, id);
    else setDraftError(null);
  }

  const session = useThread(threadId, setThreadError);
  const { backend, backendConfig } = session;

  const { reconnect } = useBackendWarmup(threadId, backend);
  // This thread's commands, so its sent messages that ran one show it
  // highlighted (`ThreadTranscript`'s `commands`).
  const slashCommands = availableCommands(
    backend.caps.compaction,
    session.agentCommands,
  );
  const replyStartedAt =
    sending && info.runningSince !== undefined
      ? info.runningSince * 1000
      : null;
  // What the banner about a hit usage limit does.
  const onRateLimit = (act: (threadId: string) => Promise<void>) => () => {
    if (threadId) act(threadId).catch((e) => setThreadError(String(e)));
  };

  // "/clear" and "/compact" — the composer decided the user typed one (and
  // that it's allowed right now); this is what they do to the thread.
  async function runCommand(name: string) {
    // A new thread has nothing to clear or compact.
    if (!threadId) return;
    if (name === "clear") {
      clearErrors();
      try {
        await api.clearThread(threadId);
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
      clearErrors();
      setSending(true);
      try {
        await backend.compact(threadId);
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
    clearErrors();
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
    clearErrors();
    const message: PendingMessage = {
      clientId: crypto.randomUUID(),
      text,
      attachments,
      time: Date.now(),
    };
    const id = threadId ?? (await startThread(message));
    if (!id) return;
    if (threadId) {
      addPendingMessage(id, message);
      setSending(true);
    }
    try {
      await backend.send(id, message);
      const title = await api.getThreadTitle(id);
      setThreadTitle(id, title);
    } catch (e) {
      setThreadStreamError(id, String(e));
      setSending(false);
    }
  }

  // A new thread's first message: this is where it gets an id and becomes a
  // real thread (`promoteDraft`), with the checkout it picked locked
  // in on the backend before anything can run in it. `message` (a prompt, not
  // a shell escape) shows straight away while that happens. Resolves to the
  // new id, or null if that failed.
  async function startThread(message?: PendingMessage): Promise<string | null> {
    const cwd = worktreeCwd;
    const id = promoteDraft();
    if (!id) return null;
    // From here on its errors go to its stream (`setThreadStreamError(id, …)`):
    // this closure's `threadId` is still null.
    startNewThreadStream(id);
    if (message) {
      addPendingMessage(id, message);
      setSending(true);
    }
    try {
      await api.setThreadRoot(id, projectRoot, cwd);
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
    clearErrors();
    setSending(true);
    try {
      await backend.retry(threadId);
    } catch (e) {
      setThreadError(String(e));
      setSending(false);
    }
  }

  return (
    <ThreadPanel
      isNewThread={isNewThread}
      isCompact={compact}
      width={transcriptWidth}
      transcriptRef={transcriptRef}
      hero={
        <NewThreadHero
          projectRoot={projectRoot}
          onPrefill={(text) => setNewThreadPrefill({ text })}
        />
      }
      transcript={
        <>
          <TranscriptProjectContext.Provider value={projectRoot}>
            <UiSendContext.Provider value={uiSend}>
              <ThreadTranscript
                commands={slashCommands}
                cacheKey={threadId ?? undefined}
                entries={entries}
                leading={leading}
                emptyState={emptyState}
                systemPrompt={info.systemPrompt ?? null}
                older={stream.older}
                historyLoaded={stream.isLoaded}
                historyError={stream.loadError}
                onReloadHistory={stream.reload}
                sending={sending}
                allowRetry={backend.caps.retry}
                replyStartedAt={replyStartedAt}
                onRetry={retry}
                isCompact={compact}
              />
            </UiSendContext.Provider>
          </TranscriptProjectContext.Provider>
          <QuoteSelection
            root={transcriptRef}
            onQuote={(text) => setQuote({ text })}
            // A side thread can't open side threads of its own.
            onSideThread={sideThread ? undefined : quoteInSideThread}
          />
        </>
      }
      composer={
        <ThreadComposer
          threadId={threadId}
          floating={!isNewThread}
          session={session}
          sending={sending}
          usage={info.usage}
          notices={{
            errors: errors.map((error) => ({
              ...error,
              onContinue:
                !sending &&
                backend.ready &&
                backendConfig?.kind !== "acp" &&
                /^Stopped after \d+ agent iterations without finishing\. Send Continue to keep going\.$/.test(
                  error.message,
                )
                  ? () => void submitPrompt("Continue.")
                  : undefined,
            })),
            onDismissError: clearErrors,
            acpRestoreFailed: info.sessionLost?.message ?? null,
            onRetryAcpSession: reconnect,
            acpHistoryTruncated: info.isHistoryHidden ?? false,
            acpAgentLabel: backendConfig?.label ?? null,
          }}
          rateLimit={{
            rateLimit: info.rateLimit ?? null,
            onArmAutoResume: onRateLimit(api.armRateLimitResume),
            onAlreadyReset: onRateLimit(api.resumeRateLimitNow),
            onDismiss: onRateLimit(api.dismissRateLimitResume),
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
          onHeightChange={onComposerHeight}
          prefill={isNewThread ? newThreadPrefill : null}
          quote={quote}
          onQuoteInserted={() => setQuote(null)}
        />
      }
      footer={
        <StartsWithRow
          checkoutPath={projectRoot === null ? null : worktreeCwd}
          acpAgentLabel={
            backendConfig?.kind === "acp" ? backendConfig.label : null
          }
        />
      }
    />
  );
}
