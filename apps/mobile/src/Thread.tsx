import { useThreadStream } from "@ai-leash/client/threads";
import { SUB_AGENTS, useTopic } from "@ai-leash/client/topics";
import {
  promptThreadId,
  type RemotePrompt,
  supports,
} from "@ai-leash/core/remote";
import type { SubAgent } from "@ai-leash/core/types";
import { ThreadScreen } from "@ai-leash/ui/mobile";
import { connectAgain, connectionOf, useAnswers } from "./connection";
import type { ComputerHosts } from "./link/computerHosts";
import type { ComputerLink, HostLink } from "./link/hostLink";
import type { ComputerLists } from "./useLists";
import {
  goBack,
  openScreen,
  replaceScreen,
  type ThreadScreenRef,
} from "./useScreen";

const isAbout = (prompt: RemotePrompt, threadId: string) =>
  prompt.request.threadId === threadId || promptThreadId(prompt) === threadId;

const NONE: SubAgent[] = [];

/** One thread of the computer the app is on. Key it by its id. */
export function Thread({
  link,
  hosts,
  current,
  lists: { all },
  screen: { threadId, parentId, isToolsOpen },
}: {
  link: HostLink;
  hosts: ComputerHosts;
  current: ComputerLink;
  lists: ComputerLists;
  screen: ThreadScreenRef;
}) {
  const { streams, topics } = hosts(current.id);
  const stream = useThreadStream(streams, threadId);
  const { runningSince, rateLimit } = stream.info;
  const answers = useAnswers(link, hosts, current);

  const canFollow = supports(current, "sub_agents");
  const subAgentsOf = (id: string | null) =>
    canFollow && id ? { threadId: id } : null;
  const own = useTopic(topics, SUB_AGENTS, subAgentsOf(threadId)).value;
  const siblings = useTopic(topics, SUB_AGENTS, subAgentsOf(parentId)).value;

  const thread = all.threads.find((t) => t.id === threadId);
  const subAgent = siblings?.find((s) => s.id === threadId);

  const open = (id: string) => {
    const next = {
      threadId: id,
      parentId: own?.some((s) => s.id === id) ? threadId : null,
      isToolsOpen: false,
    };
    if (isToolsOpen) replaceScreen(next);
    else openScreen(next);
  };

  return (
    <ThreadScreen
      connection={connectionOf(current)}
      open={
        thread
          ? { kind: "thread", thread }
          : subAgent
            ? { kind: "sub-agent", subAgent }
            : null
      }
      entries={stream.entries}
      historyLoaded={stream.isLoaded}
      historyError={stream.loadError}
      onReloadHistory={stream.reload}
      older={stream.older}
      runningSince={runningSince === undefined ? null : runningSince * 1000}
      errors={stream.errors}
      onDismissError={(id) => streams.dismissErrors(threadId, id)}
      rateLimit={rateLimit ?? null}
      lists={all}
      subAgents={own ?? NONE}
      sideThreads={all.threads
        .filter((t) => t.mainThreadId === threadId)
        .sort((a, b) => b.updatedAt - a.updatedAt)}
      prompts={current.prompts.filter((p) => isAbout(p, threadId))}
      // Set in here only while they're kept from phones.
      keptPrompt={current.threads.find((t) => t.id === threadId)?.waitingFor}
      {...answers}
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
