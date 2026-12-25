import { useThreadStream } from "@ai-leash/client/threads";
import type { RemotePrompt } from "@ai-leash/core/remote";
import type { PanelEntry } from "@ai-leash/core/transcript";
import {
  isRunning,
  type OpenThread,
  ThreadScreen,
  type ThreadSheet,
} from "@ai-leash/ui/mobile";
import { useToast } from "@ai-leash/ui/primitives";
import { useCallback, useEffect, useState } from "react";
import { takesPlanFeedback, whyNot, whyTooOld } from "./access";
import { connectAgain, connectionOf, useSendAnswer } from "./connection";
import { messageOf } from "./errors";
import { FileLinks } from "./FileLinks";
import type { RelatedThreads, ThreadHost } from "./host/threadHosts";
import type { ComputerLink, HostLink } from "./link/hostLink";
import { rememberProject } from "./newThreadSettings";
import { useDiffTool } from "./useDiff";
import { filesTool, whyNoFiles } from "./useFiles";
import { useGitTool } from "./useGit";
import { useQuotas } from "./useQuotas";
import { useRelatedThreads } from "./useRelatedThreads";
import {
  goBack,
  openScreen,
  replaceScreen,
  type ThreadScreenRef,
  useSheet,
} from "./useScreen";
import { useQuoteInSideThread, useThreadActions } from "./useThreadActions";
import { useThreadRow } from "./useThreadRow";
import { useUsageLimit } from "./useUsageLimit";
import { useWriting } from "./useWriting";

/** When the last turn began. */
const lastTurnAt = (entries: readonly PanelEntry[]) =>
  entries.findLast(
    (e) => e.kind === "turn_start" || (e.kind === "text" && e.role === "user"),
  );

const isAbout = ({ request }: RemotePrompt, threadId: string) =>
  request.threadId === threadId || request.ownerThreadId === threadId;

function findRelated(
  related: RelatedThreads | null,
  id: string,
): OpenThread | null {
  const subAgent = related?.subAgents.find((s) => s.id === id);
  if (subAgent) return { kind: "sub-agent", subAgent };
  const sideThread = related?.sideThreads.find((s) => s.id === id);
  return sideThread ? { kind: "side-thread", sideThread } : null;
}

/** One thread of the computer the app is on. Key it by its id. */
export function Thread({
  link,
  host,
  current,
  screen: { threadId, parentId, sheet, isNew },
}: {
  link: HostLink;
  host: ThreadHost;
  current: ComputerLink;
  screen: ThreadScreenRef;
}) {
  const stream = useThreadStream(host.streams, threadId);
  const { threads, prompts } = current;
  // One of another's isn't in the list, nor done.
  const thread = useThreadRow(host, current, parentId ? null : threadId);
  const parent = threads.find((t) => t.id === parentId);
  const answer = useSendAnswer(link, current);

  // What belongs to it and runs under it can only have changed with one of
  // these.
  const [changed, setChanged] = useState(0);
  // The thread whose "Earlier history not shared" was dismissed: as on the
  // desktop, until it's opened again.
  const [historyDismissedIn, setHistoryDismissedIn] = useState<string | null>(
    null,
  );
  const turn = lastTurnAt(stream.entries);
  const version = JSON.stringify([
    current.phase,
    turn && "time" in turn ? turn.time : null,
    stream.turnEndedAt,
    changed,
    // A side thread is in the list while it runs.
    [thread ?? threads.find((t) => t.id === threadId), parent].map((t) => [
      t?.state,
      t?.runningSubAgents,
      t?.runningTerminals,
    ]),
  ]);
  const own = useRelatedThreads(host, threadId, version);
  const siblings = useRelatedThreads(host, parentId, version);

  const goTo = (id: string) => {
    const isOwn = findRelated(own, id) !== null;
    const next = {
      threadId: id,
      parentId: isOwn ? threadId : null,
      sheet: null,
    };
    if (sheet) replaceScreen(next);
    else openScreen(next);
  };

  const openSheet = useCallback(
    (next: ThreadSheet) => {
      const screen = { threadId, parentId, isNew, sheet: next };
      // What the menu leads to takes its place.
      if (sheet === "menu" || sheet === "finish") replaceScreen(screen);
      else openScreen(screen);
    },
    [threadId, parentId, isNew, sheet],
  );
  const onSheetChange = useSheet(sheet, openSheet);

  // What a new thread is for next.
  const projectId = thread?.projectId;
  useEffect(() => {
    if (projectId) rememberProject(current.id, projectId);
  }, [current.id, projectId]);

  const open: OpenThread | null = thread
    ? { kind: "thread", thread }
    : (findRelated(siblings, threadId) ??
      (isNew
        ? { kind: "side-thread", sideThread: { id: threadId, updatedAt: 0 } }
        : null));
  const cannotWrite =
    open?.kind === "sub-agent"
      ? "Only its thread writes to it."
      : whyNot(current, "compose", "write");
  const writing = useWriting({
    link,
    host,
    threadId,
    isOn: open !== null && current.features !== null && !cannotWrite,
    canReview: !whyTooOld(current, "review", "review"),
    isRunning: isRunning(open),
    stream,
    sheet,
    onSheetChange,
  });
  const actions = useThreadActions({
    host,
    current,
    thread: open,
    sheet,
    canCompact: writing?.options?.canCompact === true,
    onLimitForgotten: () => setChanged((n) => n + 1),
  });
  const quoteInSideThread = useQuoteInSideThread(host, current, threadId);
  const showToast = useToast();
  /** Something done to what runs under it, unless this phone may not. */
  const onRunning = (
    feature: string,
    work: (id: string) => Promise<unknown>,
  ) =>
    current.features && !whyNot(current, feature, "")
      ? (id: string) => {
          work(id).then(
            () => setChanged((n) => n + 1),
            (e) => showToast({ type: "error", body: messageOf(e) }),
          );
        }
      : undefined;
  const { limitActions, cannotResume } = useUsageLimit(host, current, threadId);
  const quotas = useQuotas(
    host,
    current,
    sheet === "options" || sheet === "usage" || (sheet === "tools" && !writing),
  );
  const checkout = { threadId };
  const isToolsOpen = sheet === "tools";
  // Its agent may have switched by the time a turn is over.
  const gitTool = useGitTool(
    host,
    current,
    checkout,
    thread?.projectId != null,
    `${isRunning(open)} ${isToolsOpen}`,
  );
  const diffTool = useDiffTool(host, current, checkout, isToolsOpen);
  const { usage } = stream;

  // One that belongs to another is in the same checkout.
  const isInProject = (thread ?? parent)?.projectId != null;
  const canOpenFiles =
    isInProject && current.features !== null && !whyNoFiles(current);

  return (
    <FileLinks of={canOpenFiles ? checkout : null}>
      <ThreadScreen
        connection={connectionOf(current)}
        open={open}
        entries={stream.entries}
        historyLoaded={stream.historyLoaded}
        historyError={stream.historyError}
        onReloadHistory={stream.reloadHistory}
        older={{
          count: stream.olderCount,
          hasMore: stream.hasOlder,
          isLoading: stream.isLoadingOlder,
          error: stream.olderError,
          onLoad: stream.loadOlder,
        }}
        plans={stream.plans}
        error={stream.error}
        onDismissError={() => host.streams.setError(threadId, null)}
        sessionLost={stream.acpRestoreFailed}
        isHistoryHidden={
          stream.acpHistoryTruncated && historyDismissedIn !== threadId
        }
        onDismissHistory={() => setHistoryDismissedIn(threadId)}
        rateLimit={stream.rateLimit}
        limitActions={limitActions}
        // Once is enough.
        cannotResume={cannotResume === cannotWrite ? undefined : cannotResume}
        usage={
          usage && {
            usedTokens: usage.prompt + usage.completion,
            contextLength: usage.contextLength ?? null,
          }
        }
        quotas={quotas}
        // One that belongs to another has that one's.
        git={thread?.projectId ? gitTool : null}
        diff={thread?.projectId ? diffTool : null}
        files={thread?.projectId ? filesTool(current, checkout) : null}
        canOpenFiles={canOpenFiles}
        threads={threads}
        subAgents={own?.subAgents ?? []}
        sideThreads={own?.sideThreads ?? []}
        terminals={own?.terminals ?? []}
        onStopSubAgent={onRunning("compose", (id) => host.api.compose.stop(id))}
        onForgetSubAgentLimit={onRunning("usage", (id) =>
          host.api.usage.forgetLimit(id),
        )}
        onStopTerminal={onRunning("thread_actions", (id) =>
          host.api.threadActions.stopTerminal(id),
        )}
        // A side thread can't have any of its own.
        onQuoteInSideThread={
          open?.kind === "thread" ? quoteInSideThread : undefined
        }
        prompts={prompts.filter((p) => isAbout(p, threadId))}
        onAnswerPermission={(requestId, approved, feedback) =>
          answer({ type: "answer_permission", requestId, approved, feedback })
        }
        canRejectWithFeedback={takesPlanFeedback(current)}
        onAnswerQuestion={(requestId, reply) =>
          answer({ type: "answer_elicitation", requestId, answer: reply })
        }
        writing={writing}
        cannotWrite={cannotWrite ?? undefined}
        actions={actions}
        sheet={sheet}
        onSheetChange={onSheetChange}
        onOpenThread={goTo}
        onOpenRelated={goTo}
        onBack={goBack}
        onRetry={link.retryNow}
        onConnect={() => connectAgain(link, current)}
      />
    </FileLinks>
  );
}
