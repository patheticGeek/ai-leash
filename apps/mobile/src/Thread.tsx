import { useThreadStream } from "@ai-leash/client/threads";
import {
  BACKGROUND_TERMINALS,
  SUB_AGENTS,
  useTopic,
} from "@ai-leash/client/topics";
import {
  promptThreadId,
  type RemotePrompt,
  supports,
} from "@ai-leash/core/remote";
import type { NamedTerminal } from "@ai-leash/core/text";
import { isTurnRunning } from "@ai-leash/core/transcript";
import type {
  BackgroundTerminal,
  HostMethods,
  SubAgent,
} from "@ai-leash/core/types";
import {
  type OpenThread,
  ThreadScreen,
  type ThreadSheet,
} from "@ai-leash/ui/mobile";
import { useToast } from "@ai-leash/ui/primitives";
import { useCallback, useEffect, useState } from "react";
import { whyNoActions, whyNoTerminals, whyNot } from "./access";
import { connectAgain, connectionOf, useAnswers } from "./connection";
import { explain } from "./errors";
import { FileLinks } from "./FileLinks";
import type { ComputerHosts } from "./link/computerHosts";
import type { ComputerLink, HostLink } from "./link/hostLink";
import { rememberProject } from "./newThreadSettings";
import { ResolveTabMention, TabMentionScope } from "./TabMentions";
import { useActions } from "./useActions";
import { useDiffTool } from "./useDiff";
import { filesTool, whyNoFiles } from "./useFiles";
import { useGitTool } from "./useGit";
import { useImages } from "./useImages";
import type { ComputerLists } from "./useLists";
import { useQuotas } from "./useQuotas";
import {
  goBack,
  openScreen,
  replaceScreen,
  type ThreadScreenRef,
  useSheet,
} from "./useScreen";
import { useQuoteInSideThread, useThreadActions } from "./useThreadActions";
import { useThreadWorktrees } from "./useThreadWorktrees";
import { useUsageLimit } from "./useUsageLimit";
import { useWriting } from "./useWriting";

const isAbout = (prompt: RemotePrompt, threadId: string) =>
  prompt.request.threadId === threadId || promptThreadId(prompt) === threadId;

const NONE: SubAgent[] = [];
const NO_TERMINALS: BackgroundTerminal[] = [];

/** One thread of the computer the app is on. Key it by its id. */
export function Thread({
  link,
  hosts,
  current,
  lists: { all, toldAt },
  screen: { threadId, parentId, sheet },
}: {
  link: HostLink;
  hosts: ComputerHosts;
  current: ComputerLink;
  lists: ComputerLists;
  screen: ThreadScreenRef;
}) {
  const computer = hosts(current.id);
  const { streams, topics, loader } = computer;
  const stream = useThreadStream(streams, threadId);
  const { runningSince, rateLimit, usage } = stream.info;
  const answers = useAnswers(link, hosts, current);

  const canFollow = supports(current, "sub_agents");
  const subAgentsOf = (id: string | null) =>
    canFollow && id ? { threadId: id } : null;
  const own = useTopic(topics, SUB_AGENTS, subAgentsOf(threadId)).value;
  const siblings = useTopic(topics, SUB_AGENTS, subAgentsOf(parentId)).value;
  const terminals = useTopic(
    topics,
    BACKGROUND_TERMINALS,
    supports(current, "background_terminals") ? { threadId } : null,
  ).value;

  // The thread whose "Earlier history not shared" was dismissed: as on the
  // desktop, until it's opened again.
  const [historyDismissedIn, setHistoryDismissedIn] = useState<string | null>(
    null,
  );

  const thread = all.threads.find((t) => t.id === threadId);
  const subAgent = siblings?.find((s) => s.id === threadId);

  // A done one from further on, which the computer only tells of when asked.
  const isMissing =
    !thread &&
    !parentId &&
    current.phase === "connected" &&
    supports(current, "threads.find");
  // biome-ignore lint/correctness/useExhaustiveDependencies: once more after a new connection (`toldAt`)
  useEffect(() => {
    // What's in it says why, if it isn't there.
    if (isMissing) loader.find(threadId).catch(() => {});
  }, [loader, isMissing, threadId, toldAt]);

  const goTo = (id: string) => {
    const next = {
      threadId: id,
      parentId: own?.some((s) => s.id === id) ? threadId : null,
      sheet: null,
    };
    if (sheet) replaceScreen(next);
    else openScreen(next);
  };

  const openSheet = useCallback(
    (next: ThreadSheet) => {
      const screen = { threadId, parentId, sheet: next };
      // What the menu leads to takes its place.
      if (sheet === "menu" || sheet === "finish") replaceScreen(screen);
      else openScreen(screen);
    },
    [threadId, parentId, sheet],
  );
  const onSheetChange = useSheet(sheet, openSheet);

  // What a new thread is for next.
  const projectId = thread?.projectId;
  useEffect(() => {
    if (projectId) rememberProject(current.id, projectId);
  }, [current.id, projectId]);

  const open: OpenThread | null = thread
    ? { kind: "thread", thread }
    : subAgent
      ? { kind: "sub-agent", subAgent }
      : null;
  const cannotWrite =
    open?.kind === "sub-agent"
      ? "Only its thread writes to it."
      : whyNot(current, "threads.send", "write");
  const { writing, isSending } = useWriting({
    link,
    computer,
    threadId,
    thread,
    stream,
    isOn: open !== null && current.methods !== null && !cannotWrite,
    canReview: supports(current, "review_comments"),
    sheet,
    onSheetChange,
  });
  const actions = useThreadActions({
    computer,
    current,
    thread: open,
    sheet,
    canCompact: writing?.options?.canCompact === true,
  });
  const sideThreads = all.threads
    .filter((t) => t.mainThreadId === threadId)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const quoteInSideThread = useQuoteInSideThread(
    computer,
    current,
    threadId,
    sideThreads,
  );
  const showToast = useToast();
  /** Something done to what runs under it, unless this phone may not. */
  const onRunning = (
    method: keyof HostMethods,
    work: (id: string) => Promise<unknown>,
  ) =>
    current.methods && !whyNot(current, method, "")
      ? (id: string) => {
          work(id).catch((e) => showToast({ type: "error", body: explain(e) }));
        }
      : undefined;
  const { limitActions, cannotResume } = useUsageLimit(
    computer,
    current,
    threadId,
  );
  const checkout = { threadId };
  // A side thread has none of its checkout's tools, as on the desktop.
  const hasTools = !!thread?.projectId && thread.mainThreadId === undefined;
  // Read whether or not Tools is open: it's also under the message box.
  const gitTool = useGitTool(computer, current, checkout, hasTools);
  const worktrees = useThreadWorktrees({
    computer,
    current,
    thread: hasTools ? thread : undefined,
    isRunning: isSending || thread?.state === "running",
    isOpen: sheet === "checkout",
  });
  const diffTool = useDiffTool(computer, current, checkout, sheet === "tools");
  // Followed while the thread is open: Tools' button says what runs.
  const actionsThere = useActions(computer, current, checkout, hasTools);
  const quotas = useQuotas(computer, current);
  const loadImage = useImages(computer, supports(current, "attachments.bytes"));

  // One that belongs to another is in the same checkout.
  const parent = all.threads.find((t) => t.id === parentId);
  // A sub-agent's are listed with its thread's.
  const terminalsOf = {
    threadId: open?.kind === "sub-agent" && parentId ? parentId : threadId,
  };
  const canSeeTerminals = !whyNot(current, "terminals.stop", "");
  // Where a terminal mentioned in the transcript is, and where it opens.
  const mentionedIn = thread?.mainThreadId ?? terminalsOf.threadId;
  const openMentioned = ({ source, id }: NamedTerminal) => {
    const of = { threadId: mentionedIn };
    if (source === "action") {
      return whyNoActions(current)
        ? undefined
        : () => openScreen({ outputOf: of, actionId: id, sheet: null });
    }
    if (!current.methods || !canSeeTerminals) return undefined;
    return source === "shell"
      ? () => openScreen({ shellOf: of, terminalId: id, sheet: null })
      : () => openScreen({ outputOf: of, terminalId: id, sheet: null });
  };
  const canOpenFiles =
    (thread ?? parent)?.projectId !== undefined &&
    supports(current, "files.text") &&
    current.methods !== null;

  return (
    <FileLinks of={canOpenFiles && !whyNoFiles(current) ? checkout : null}>
      <TabMentionScope
        computer={computer}
        threadId={mentionedIn}
        open={openMentioned}
        openTask={(taskId, projectId) =>
          openScreen({ taskId, projectId, sheet: null })
        }
      >
        <ThreadScreen
          connection={connectionOf(current)}
          open={open}
          entries={stream.entries}
          historyLoaded={stream.isLoaded}
          keptAt={stream.keptAt ?? undefined}
          historyError={stream.loadError}
          onReloadHistory={stream.reload}
          older={stream.older}
          // Nobody waits for a sub-agent but its thread.
          isSending={
            open?.kind === "sub-agent" ? isTurnRunning(stream) : isSending
          }
          runningSince={runningSince === undefined ? null : runningSince * 1000}
          plans={stream.plans}
          errors={stream.errors}
          onDismissError={(id) => streams.dismissErrors(threadId, id)}
          sessionLost={stream.info.sessionLost?.message ?? null}
          isHistoryHidden={
            (stream.info.isHistoryHidden ?? false) &&
            historyDismissedIn !== threadId
          }
          onDismissHistory={() => setHistoryDismissedIn(threadId)}
          rateLimit={rateLimit ?? null}
          limitActions={limitActions}
          // Once is enough.
          cannotResume={cannotResume === cannotWrite ? undefined : cannotResume}
          usage={
            usage
              ? {
                  usedTokens: usage.promptTokens + usage.completionTokens,
                  contextLength:
                    usage.contextLength ??
                    writing?.options?.contextLength ??
                    null,
                }
              : null
          }
          quotas={quotas}
          // One that belongs to another has that one's.
          onOpenBoard={
            thread?.isBoard && projectId
              ? // In the sheet's place: Back is to the thread.
                () => replaceScreen({ boardOf: projectId, sheet: null })
              : undefined
          }
          git={hasTools ? gitTool : null}
          worktrees={worktrees}
          diff={hasTools ? diffTool : null}
          files={hasTools ? filesTool(current, checkout) : null}
          actionsTool={
            hasTools
              ? {
                  actions: actionsThere.actions,
                  cannotOpen: whyNoActions(current),
                  // In the sheet's place: Back is to the thread.
                  onOpen: () =>
                    replaceScreen({ actionsOf: checkout, sheet: null }),
                }
              : null
          }
          // An agent in no project has terminals too.
          terminalsTool={
            thread && thread.mainThreadId === undefined
              ? {
                  cannotOpen: whyNoTerminals(current),
                  onOpen: () => replaceScreen({ terminalsOf }),
                }
              : null
          }
          onOpenTerminal={
            current.methods && canSeeTerminals
              ? (terminalId) =>
                  // It's picked in the sheet of what runs.
                  replaceScreen({
                    outputOf: terminalsOf,
                    terminalId,
                    sheet: null,
                  })
              : undefined
          }
          canOpenFiles={canOpenFiles}
          loadImage={loadImage}
          lists={all}
          subAgents={own ?? NONE}
          sideThreads={sideThreads}
          terminals={terminals ?? NO_TERMINALS}
          onStopSubAgent={onRunning("threads.stop", (id) =>
            computer.host.request("threads.stop", { threadId: id }),
          )}
          onForgetSubAgentLimit={onRunning("usage.forget_limit", (id) =>
            computer.host.request("usage.forget_limit", { threadId: id }),
          )}
          onStopTerminal={onRunning("terminals.stop", (terminalId) =>
            computer.host.request("terminals.stop", { terminalId }),
          )}
          // A side thread can't have any of its own.
          onQuoteInSideThread={
            thread && thread.mainThreadId === undefined
              ? quoteInSideThread
              : undefined
          }
          prompts={current.prompts.filter((p) => isAbout(p, threadId))}
          // Set in here only while they're kept from phones.
          keptPrompt={
            current.threads.find((t) => t.id === threadId)?.waitingFor
          }
          {...answers}
          // What goes by the notification service instead has no room for it.
          canRejectWithFeedback={supports(current, "prompts.answer_permission")}
          writing={writing}
          cannotWrite={cannotWrite ?? undefined}
          actions={actions}
          sheet={sheet}
          onSheetChange={onSheetChange}
          onOpenThread={goTo}
          ResolveTabMention={ResolveTabMention}
          onOpenRelated={goTo}
          onBack={goBack}
          onRetry={link.retryNow}
          onConnect={() => connectAgain(link, current)}
        />
      </TabMentionScope>
    </FileLinks>
  );
}
