import { useThreadStream } from "@ai-leash/client/threads";
import { SUB_AGENTS, useTopic } from "@ai-leash/client/topics";
import {
  promptThreadId,
  type RemotePrompt,
  supports,
} from "@ai-leash/core/remote";
import { isTurnRunning } from "@ai-leash/core/transcript";
import type { SubAgent } from "@ai-leash/core/types";
import {
  type OpenThread,
  ThreadScreen,
  type ThreadSheet,
} from "@ai-leash/ui/mobile";
import { useCallback, useEffect, useRef } from "react";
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
import { useWriting } from "./useWriting";

const isAbout = (prompt: RemotePrompt, threadId: string) =>
  prompt.request.threadId === threadId || promptThreadId(prompt) === threadId;

const NONE: SubAgent[] = [];

/** Why nothing can be written in it, for the user. Null: it can be, or nobody
 * knows yet. */
function whyNot(
  computer: ComputerLink,
  open: OpenThread | null,
): string | null {
  if (open?.kind === "sub-agent") return "Only its thread writes to it.";
  const { name, phase, methods, access } = computer;
  if (!supports(computer, "threads.send")) {
    return methods || phase === "connected"
      ? `Update AI Leash on ${name} to write from here.`
      : null;
  }
  return access.level === "read_write"
    ? null
    : `This phone can only read. Give it Read & write on ${name}, in Settings > Connectivity.`;
}

/** One thread of the computer the app is on. Key it by its id. */
export function Thread({
  link,
  hosts,
  current,
  lists: { all },
  screen: { threadId, parentId, sheet },
}: {
  link: HostLink;
  hosts: ComputerHosts;
  current: ComputerLink;
  lists: ComputerLists;
  screen: ThreadScreenRef;
}) {
  const computer = hosts(current.id);
  const { streams, topics } = computer;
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

  const goTo = (id: string) => {
    const next = {
      threadId: id,
      parentId: own?.some((s) => s.id === id) ? threadId : null,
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
    : subAgent
      ? { kind: "sub-agent", subAgent }
      : null;
  const cannotWrite = whyNot(current, open);
  const { writing, isSending } = useWriting({
    computer,
    threadId,
    thread,
    stream,
    isOn: open !== null && current.methods !== null && !cannotWrite,
    sheet,
    onSheetChange,
  });

  return (
    <ThreadScreen
      connection={connectionOf(current)}
      open={open}
      entries={stream.entries}
      historyLoaded={stream.isLoaded}
      historyError={stream.loadError}
      onReloadHistory={stream.reload}
      older={stream.older}
      // Nobody waits for a sub-agent but its thread.
      isSending={open?.kind === "sub-agent" ? isTurnRunning(stream) : isSending}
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
