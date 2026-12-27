import { ownError, useThreadStream } from "@ai-leash/client/threads";
import { availableCommands } from "@ai-leash/core/text";
import {
  isTurnRunning,
  isWaitingForTurn,
  type PendingMessage,
  type SentMessage,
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
import { threadStreams } from "../../data/threadStreams";
import { stopThread, useThreadRow } from "../../data/threads";
import { host } from "../../lib/host";
import { useDraftCheckout } from "../../lib/useDraftCheckout";
import { threadReady, useAppStore } from "../../store";
import NewThreadHero from "./containers/NewThreadHero";
import QuoteSelection from "./containers/QuoteSelection";
import StartsWithRow from "./containers/StartsWithRow";
import ThreadComposer from "./containers/ThreadComposer";
import ThreadTranscript from "./containers/ThreadTranscript";
import { useAgentConnection } from "./hooks/useAgentConnection";
import { useThread } from "./hooks/useThread";
import { TranscriptProjectContext } from "./hooks/useThreadSource";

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
  const thread = useThreadRow(threadId);
  const transcriptWidth = usePreference("transcriptWidth");
  const startDraft = useAppStore((s) => s.startDraft);
  const setDraftWorktree = useAppStore((s) => s.setDraftWorktree);
  const setDraftNewWorktree = useAppStore((s) => s.setDraftNewWorktree);
  const draftCheckout = useDraftCheckout();
  // No id yet: a new thread that has never had a message sent — the
  // centered layout below, rather than the normal bottom-pinned one. Flips
  // (without a remount — `TabContentHost` keys it on `viewEpoch`, not the id)
  // the instant `submitPrompt` calls `startDraft`.
  const isNewThread = threadId === null;
  // The worktree a new thread has picked via `CheckoutBar` (`null` is the
  // primary checkout), else the thread's own — fixed for the rest of
  // its life once it has started.
  const worktreePath = isNewThread
    ? draftCheckout.worktreePath
    : (thread?.worktreePath ?? null);

  const stream = useThreadStream(threadStreams, threadId);
  const { entries, info, pending } = stream;
  const mark = turnMark(stream);
  // The mark of the turn the user stopped: it's over for them, though its agent
  // can take a moment to end it.
  const [stoppedTurn, setStoppedTurn] = useState<string | null>(null);
  // Excludes *autonomous* turns (the model reacting to a finished background
  // sub-agent) — the user isn't waiting on those, so they shouldn't show
  // the Stop button or block a new send.
  const isGenerating =
    isTurnRunning(stream) && !info.isAutonomous && mark !== stoppedTurn;
  // Something else the host does here, until it answers.
  const [isWorking, setWorking] = useState(false);
  // What went out last. Its agent may have to start first, so it's on its way
  // until the host says what came of it.
  const [sent, setSent] = useState<SentMessage | null>(null);
  if (sent && sent.mark !== mark) setSent(null);
  const isOnItsWay =
    pending !== null ||
    (isWaitingForTurn(stream, sent) && mark !== stoppedTurn);
  const sending = isGenerating || isOnItsWay || isWorking;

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

  // The error banners are the stream's (`data/threadStreams.ts`), so one that lands
  // while the thread is hidden is still there when it's shown — but a new
  // thread has no stream yet, so its errors stay here until it has an id.
  const [draftError, setDraftError] = useState<ErrorNotice | null>(null);
  const draftErrors = draftError ? [draftError] : [];
  const errors = threadId ? stream.errors : draftErrors;
  const setThreadError = useCallback(
    (message: string | null) =>
      threadId
        ? threadStreams.setError(threadId, message)
        : setDraftError(message === null ? null : ownError(message)),
    [threadId],
  );
  // One of them, or all.
  function clearErrors(id?: string) {
    if (threadId) threadStreams.dismissErrors(threadId, id);
    else setDraftError(null);
  }

  const session = useThread(threadId, setThreadError);
  const { options, queue, isReady } = session;
  const agentName = options?.agent.name ?? null;
  const isExternal = options?.agent.isExternal ?? false;

  // It has to wait after all, as another turn began meanwhile: the queue shows
  // it from here on.
  const isQueued = queue.some((m) => m.clientId === pending?.clientId);
  useEffect(() => {
    if (!threadId || !pending || !isQueued) return;
    threadStreams.setPending(threadId, null);
    setSent(null);
  }, [threadId, pending, isQueued]);

  const { reconnect } = useAgentConnection(threadId, isReady);
  // This thread's commands, so its sent messages that ran one show it
  // highlighted (`ThreadTranscript`'s `commands`).
  const slashCommands = availableCommands(
    options?.canCompact ?? false,
    options?.commands ?? [],
  );
  const replyStartedAt =
    sending && info.runningSince !== undefined
      ? info.runningSince * 1000
      : null;
  // What the banner about a hit usage limit does.
  const onRateLimit = (
    method:
      | "usage.resume_at_reset"
      | "usage.resume_now"
      | "usage.dismiss_limit",
  ) => {
    if (!threadId) return;
    host.request(method, { threadId }).catch((e) => setThreadError(String(e)));
  };

  // Has the host do something in this thread that isn't a message, and says
  // why if it can't.
  async function work(id: string, run: () => Promise<unknown>) {
    threadStreams.dismissErrors(id);
    setWorking(true);
    try {
      await run();
    } catch (e) {
      threadStreams.setError(id, String(e));
    }
    // Not a `finally`: the React Compiler can't compile one yet, and the
    // `catch` above already swallows every error.
    setWorking(false);
  }

  // "/clear" and "/compact" — the composer decided the user typed one (and
  // that it's allowed right now); this is what they do to the thread.
  async function runCommand(name: string) {
    // A new thread has nothing to clear or compact.
    if (!threadId) return;
    if (name === "clear") {
      await work(threadId, () => host.request("threads.clear", { threadId }));
    }
    if (name === "compact") {
      await work(threadId, () => host.request("threads.compact", { threadId }));
    }
  }

  // Makes the new thread a real one without a message. Null if that failed.
  async function startWithout(): Promise<string | null> {
    try {
      return await startDraft(null);
    } catch (e) {
      setThreadError(String(e));
      return null;
    }
  }

  // Runs `command` as a shell command right away (no permission prompt:
  // typing "!<command>" *is* the approval) and the result lands in the
  // transcript as a tool call. Whether it went out, as for `submitPrompt`.
  async function runShellEscape(command: string): Promise<boolean> {
    clearErrors();
    // In a new thread this is what it starts with.
    const id = threadId ?? (await startWithout());
    if (!id) return false;
    await work(id, () =>
      host.request("threads.run_command", { threadId: id, command }),
    );
    return true;
  }

  // Sends a message: at once, or with `isLater` once the turn that runs is over
  // (which the host sees to). A new thread's first is what makes it a real one
  // (`startDraft`). The comments of a `review` go with it, and are drafts no
  // more: the host writes them into it, and `text` shows it until then. The
  // guards about whether the *user* is allowed to send right now live in the
  // composer, not here. Resolves to whether the host took it: if not, it's still
  // the user's to send.
  async function submitPrompt(
    text: string,
    attachments: Attachment[] = [],
    isLater = false,
    review?: { commentIds: string[]; note: string },
  ): Promise<boolean> {
    if (!isReady) return false;
    clearErrors();
    const message: PendingMessage = {
      clientId: crypto.randomUUID(),
      text,
      attachments,
      time: Date.now(),
    };
    if (!isLater) setSent({ clientId: message.clientId, mark });
    const said = review ? review.note : text;
    const commentIds = review?.commentIds;
    try {
      if (!threadId) {
        await startDraft(message);
        return true;
      }
      if (!isLater) threadStreams.setPending(threadId, message);
      // With what was picked just now.
      await threadReady(threadId);
      await host.request("threads.send", {
        threadId,
        clientId: message.clientId,
        text: said,
        attachments: attachments.map((a) => a.id),
        commentIds,
      });
      return true;
    } catch (e) {
      if (threadId && !isLater) threadStreams.setPending(threadId, null);
      setSent(null);
      setThreadError(String(e));
      return false;
    }
  }

  async function stop(): Promise<boolean> {
    if (!threadId) return true;
    setStoppedTurn(mark);
    try {
      await stopThread(threadId);
    } catch (e) {
      setThreadError(String(e));
    }
    return true;
  }

  // A `choices` option in a ```ui block (`ui/UiBlock.tsx`) sends its
  // message as the user's next turn. Withheld (options disabled) while a
  // reply is running.
  const uiSend =
    sending || !isReady
      ? null
      : (message: string) => void submitPrompt(message);

  async function retry() {
    if (!threadId || sending || !options?.canRetry || !isReady) return;
    await work(threadId, () => host.request("threads.retry", { threadId }));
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
                allowRetry={options?.canRetry ?? false}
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
                isReady &&
                !isExternal &&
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
            acpAgentLabel: agentName,
          }}
          rateLimit={{
            rateLimit: info.rateLimit ?? null,
            onArmAutoResume: () => onRateLimit("usage.resume_at_reset"),
            onAlreadyReset: () => onRateLimit("usage.resume_now"),
            onDismiss: () => onRateLimit("usage.dismiss_limit"),
          }}
          compact={compact}
          showCheckout={showCheckout && projectRoot !== null}
          takesFocusRequests={!sideThread}
          checkout={{
            projectRoot: projectRoot ?? "",
            worktreePath,
            newWorktree: isNewThread ? draftCheckout.newWorktree : null,
            editable: isNewThread,
            // Only reachable while `editable` (a new thread) — the worktree
            // is fixed for the rest of the thread's life once it's
            // started (see `CheckoutBarProps.editable`'s doc comment).
            // Nothing has connected yet, so there's nothing to redo.
            onWorktreeSelected: setDraftWorktree,
            onNewWorktree: setDraftNewWorktree,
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
          projectRoot={projectRoot}
          worktreePath={draftCheckout.worktreePath}
          acpAgentLabel={isExternal ? agentName : null}
        />
      }
    />
  );
}
