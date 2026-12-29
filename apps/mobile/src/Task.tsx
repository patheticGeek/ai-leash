import { useThreadStream } from "@ai-leash/client/threads";
import { AGENTS, PROJECTS, useTopic } from "@ai-leash/client/topics";
import type { Agent, Project, Thread } from "@ai-leash/core/types";
import {
  TaskScreen,
  type TaskScreenProps,
  type TaskSheet,
} from "@ai-leash/ui/mobile";
import { useCallback, useEffect, useState } from "react";
import { whyNot } from "./access";
import { boardAccess, projectNameOfBoard } from "./boardAccess";
import { connectAgain, connectionOf } from "./connection";
import { explain } from "./errors";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink, HostLink } from "./link/hostLink";
import { useBoard } from "./useBoard";
import { useFinishTask } from "./useFinishTask";
import type { ComputerLists } from "./useLists";
import {
  goBack,
  goBackFrom,
  openScreen,
  replaceScreen,
  sheetDepth,
  type TaskScreenRef,
  useSheet,
  whereIsIt,
} from "./useScreen";
import { useTask } from "./useTask";
import { useTaskAgent } from "./useTaskAgent";

/** One task of a board, of the computer the app is on. Key it by its id. */
export function Task({
  link,
  computer,
  current,
  lists,
  screen: { taskId, projectId, sheet },
}: {
  link: HostLink;
  computer: ComputerHost;
  current: ComputerLink;
  lists: ComputerLists;
  screen: TaskScreenRef;
}) {
  const { host, loader, streams } = computer;
  const { isOn, isOldHost, cannotOpen, cannotChange } = boardAccess(current);
  // It has the epics, and says when a task is another.
  const { board } = useBoard(computer, projectId, { isOn });
  const { task, isGone, error, reload, save } = useTask(computer, {
    taskId,
    version: board,
    isOn,
  });
  const threadId = task?.threadId ?? null;
  const [problem, setProblem] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const openSheet = useCallback(
    (next: TaskSheet) => {
      const ref = { taskId, projectId, sheet: next };
      // What the menu leads to takes its place.
      // Done, among the statuses, may have to be asked about first.
      if (sheet === "menu" || (sheet === "status" && next === "finish")) {
        replaceScreen(ref);
      } else openScreen(ref);
    },
    [taskId, projectId, sheet],
  );
  const onSheetChange = useSheet(sheet, openSheet);

  const trySave = (patch: Parameters<typeof save>[0]) => {
    setProblem(null);
    save(patch).catch((e) => setProblem(explain(e)));
  };
  const picks = useTaskAgent({
    computer,
    isOn: isOn && threadId === null,
    agent: task ? (task.pick ?? {}) : null,
    size: task?.size,
    areModelsOpen: sheet === "models",
    onChange: (pick) => trySave({ pick }),
  });
  const { finishTask, finish } = useFinishTask(computer, {
    onAsk: () => onSheetChange("finish"),
  });

  // A thread of a task that was done long ago isn't in the list.
  const thread = lists.all.threads.find((t) => t.id === threadId) ?? null;
  const isMissing = threadId !== null && !thread && isOn;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once more after a new connection (`toldAt`)
  useEffect(() => {
    if (isMissing) loader.find(threadId).catch(() => {});
  }, [loader, isMissing, threadId, lists.toldAt]);
  const runsWith = useRunsWith(computer, thread);
  const lastReply = useLastReply(streams, isOn ? threadId : null);
  const canStop = whyNot(current, "threads.stop", "stop a turn") === null;
  const openThread = (id: string) => {
    const next = { threadId: id, parentId: null, sheet: null };
    if (sheet) replaceScreen(next);
    else openScreen(next);
  };

  // As on the desktop, it stays here: its thread shows on this screen once it
  // has one.
  async function start() {
    setIsStarting(true);
    setProblem(null);
    try {
      await host.request("board.start_task", { taskId });
    } catch (e) {
      setProblem(explain(e));
    }
    setIsStarting(false);
  }

  async function remove() {
    const place = whereIsIt();
    setIsDeleting(true);
    try {
      await host.request("board.delete_task", { taskId });
      goBackFrom(place, sheetDepth() + 1);
    } catch (e) {
      setProblem(explain(e));
      goBackFrom(place, sheetDepth());
    }
    setIsDeleting(false);
  }

  return (
    <TaskScreen
      connection={connectionOf(current)}
      projectName={projectNameOfBoard(lists, projectId)}
      task={task}
      error={cannotOpen ?? error}
      onReload={reload}
      isGone={isGone}
      epics={board?.epics ?? []}
      isSharedCheckout={board?.isSharedCheckout ?? false}
      isOldHost={isOldHost}
      thread={thread}
      prompts={current.prompts}
      runsWith={runsWith}
      lastReply={lastReply}
      cannotChange={cannotChange}
      picks={picks}
      onSave={trySave}
      onStart={start}
      isStarting={isStarting}
      onStop={
        canStop && threadId
          ? () => {
              host
                .request("threads.stop", { threadId })
                .catch((e) => setProblem(explain(e)));
            }
          : undefined
      }
      onOpenThread={openThread}
      onFinish={(isDropped) => {
        if (task) finishTask(task, { isDropped });
      }}
      finish={finish}
      onDelete={remove}
      isWorking={isDeleting || finish.isWorking}
      problem={problem}
      onDismissProblem={() => setProblem(null)}
      sheet={sheet}
      onSheetChange={onSheetChange}
      onBack={goBack}
      onRetry={link.retryNow}
      onConnect={() => connectAgain(link, current)}
    />
  );
}

const folderOf = (path: string) => path.split(/[/\\]/).filter(Boolean).at(-1);

/** What its thread runs with, by name, as the desktop's task says it. */
function useRunsWith(
  { topics }: ComputerHost,
  thread: Thread | null,
): TaskScreenProps["runsWith"] {
  const params = thread ? {} : null;
  const agents = useTopic(topics, AGENTS, params).value?.agents;
  const projects: Project[] | undefined = useTopic(
    topics,
    PROJECTS,
    params,
  ).value;
  if (!thread) return null;
  const { agent, model, effort, mode, permission } = thread.pick ?? {};
  const offered: Agent | undefined = agents?.find((a) => a.id === agent);
  const named = (
    value: string | undefined,
    options: { value: string; name: string }[] | undefined,
  ) => options?.find((o) => o.value === value)?.name ?? value;
  const project = projects?.find((p) => p.id === thread.projectId);
  return {
    agent: { id: agent ?? "", name: offered?.name ?? agent ?? "Default" },
    model: named(model, offered?.models),
    effort: named(effort, offered?.effort?.options),
    mode: named(mode, offered?.mode?.options),
    permission: mode ? undefined : (permission ?? "ask_first"),
    worktree: thread.worktreePath && folderOf(thread.worktreePath),
    checkoutPath: thread.worktreePath ?? project?.rootPath,
    branch: thread.worktreePath ? thread.branch : project?.branch,
  };
}

/** The last thing its thread's agent said. */
function useLastReply(
  streams: ComputerHost["streams"],
  threadId: string | null,
): { content: string; createdAt: number } | null {
  const { entries, older } = useThreadStream(streams, threadId);
  const reply = entries.findLast(
    (e) => e.kind === "text" && e.role === "assistant" && e.content.trim(),
  );
  const { hasMore, isLoading, error, onLoad } = older;
  const isFurtherUp = !reply && hasMore && !isLoading && !error;
  useEffect(() => {
    if (isFurtherUp) onLoad();
  });
  return reply?.kind === "text"
    ? { content: reply.content, createdAt: reply.time / 1000 }
    : null;
}
