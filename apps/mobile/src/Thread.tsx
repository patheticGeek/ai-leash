import { useThreadStream } from "@ai-leash/client/threads";
import type { RemotePrompt } from "@ai-leash/core/remote";
import type { PanelEntry } from "@ai-leash/core/transcript";
import {
  isRunning,
  type OpenThread,
  ThreadScreen,
  type ThreadSheet,
} from "@ai-leash/ui/mobile";
import { useCallback, useEffect, useRef } from "react";
import { connectAgain, connectionOf, useSendAnswer } from "./connection";
import { draftKey } from "./drafts";
import type { RelatedThreads, ThreadHost } from "./host/threadHosts";
import type { ComputerLink, HostLink } from "./link/hostLink";
import { useRelatedThreads } from "./useRelatedThreads";
import {
  goBack,
  openScreen,
  replaceScreen,
  type ThreadScreenRef,
} from "./useScreen";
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

/** Why nothing can be written in it, for the user. Null: it can be, or nobody
 * knows yet. */
function whyNot(
  { name, phase, features, access }: ComputerLink,
  open: OpenThread | null,
): string | null {
  if (open?.kind === "sub-agent") return "Only its thread writes to it.";
  if (features ? !features.includes("compose") : phase === "connected") {
    return `Update AI Leash on ${name} to write from here.`;
  }
  return features && access.level !== "read_write"
    ? `This phone can only read. Give it Read & write on ${name}, in Settings > Connectivity.`
    : null;
}

/** One thread of the computer the app is on. Key it by its id. */
export function Thread({
  link,
  host,
  current,
  screen: { threadId, parentId, sheet },
}: {
  link: HostLink;
  host: ThreadHost;
  current: ComputerLink;
  screen: ThreadScreenRef;
}) {
  const stream = useThreadStream(host.streams, threadId);
  const { threads, prompts } = current;
  const thread = threads.find((t) => t.id === threadId);
  const parent = threads.find((t) => t.id === parentId);
  const answer = useSendAnswer(link, current);

  // What the threads that belong to it are can only have changed with one of
  // these.
  const turn = lastTurnAt(stream.entries);
  const version = JSON.stringify([
    current.phase,
    turn && "time" in turn ? turn.time : null,
    stream.turnEndedAt,
    [thread, parent].map((t) => [t?.state, t?.runningSubAgents]),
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

  // The page's history takes a moment: closing a sheet again meanwhile would
  // leave the thread.
  const isClosing = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: it has closed once `sheet` is another
  useEffect(() => {
    isClosing.current = false;
  }, [sheet]);
  const onSheetChange = useCallback(
    (next: ThreadSheet | null) => {
      if (next) return openScreen({ threadId, parentId, sheet: next });
      if (!sheet || isClosing.current) return;
      isClosing.current = true;
      goBack();
    },
    [threadId, parentId, sheet],
  );

  const open: OpenThread | null = thread
    ? { kind: "thread", thread }
    : findRelated(siblings, threadId);
  const cannotWrite = whyNot(current, open);
  const writing = useWriting({
    host,
    threadId,
    draftKey: draftKey(current.id, threadId),
    isOn: open !== null && current.features !== null && !cannotWrite,
    isRunning: isRunning(open),
    stream,
    sheet,
    onSheetChange,
  });

  return (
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
      error={stream.error}
      rateLimit={stream.rateLimit}
      threads={threads}
      subAgents={own?.subAgents ?? []}
      sideThreads={own?.sideThreads ?? []}
      prompts={prompts.filter((p) => isAbout(p, threadId))}
      onAnswerPermission={(requestId, approved) =>
        answer({ type: "answer_permission", requestId, approved })
      }
      onAnswerQuestion={(requestId, reply) =>
        answer({ type: "answer_elicitation", requestId, answer: reply })
      }
      writing={writing}
      cannotWrite={cannotWrite ?? undefined}
      sheet={sheet}
      onSheetChange={onSheetChange}
      onOpenThread={goTo}
      onOpenRelated={goTo}
      onBack={goBack}
      onRetry={link.retryNow}
      onConnect={() => connectAgain(link, current)}
    />
  );
}
