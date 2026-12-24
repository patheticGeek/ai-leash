import { useThreadStream } from "@ai-leash/client/threads";
import type { RemotePrompt } from "@ai-leash/core/remote";
import type { PanelEntry } from "@ai-leash/core/transcript";
import { type OpenThread, ThreadScreen } from "@ai-leash/ui/mobile";
import { connectAgain, connectionOf, useSendAnswer } from "./connection";
import type { RelatedThreads, ThreadHost } from "./host/threadHosts";
import type { ComputerLink, HostLink } from "./link/hostLink";
import { useRelatedThreads } from "./useRelatedThreads";
import {
  goBack,
  openScreen,
  replaceScreen,
  type ThreadScreenRef,
} from "./useScreen";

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
  screen: { threadId, parentId, isToolsOpen },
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

  const open = (id: string) => {
    const isOwn = findRelated(own, id) !== null;
    const next = {
      threadId: id,
      parentId: isOwn ? threadId : null,
      isToolsOpen: false,
    };
    if (isToolsOpen) replaceScreen(next);
    else openScreen(next);
  };

  return (
    <ThreadScreen
      connection={connectionOf(current)}
      open={
        thread ? { kind: "thread", thread } : findRelated(siblings, threadId)
      }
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
      isToolsOpen={isToolsOpen}
      onToolsOpenChange={(isOpen) => {
        if (isOpen) openScreen({ threadId, parentId, isToolsOpen: true });
        else if (isToolsOpen) goBack();
      }}
      onOpenThread={open}
      onOpenRelated={open}
      onBack={goBack}
      onRetry={link.retryNow}
      onConnect={() => connectAgain(link, current)}
    />
  );
}
