import { AGENTS, PROJECTS, useTopic } from "@ai-leash/client/topics";
import { threadsOf } from "@ai-leash/core/board";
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
  const { host, loader } = computer;
  const { isOn, isOldHost, cannotOpen, cannotChange } = boardAccess(current);
  // It has the epics, and says when a task is another.
  const { board } = useBoard(computer, projectId, { isOn });
  const { task, isGone, error, reload, save } = useTask(computer, {
    taskId,
    version: board,
    isOn,
  });
  const linked = task ? threadsOf(task) : [];
  // The one it's about when it's the only one.
  const threadId = linked.length === 1 ? linked[0].id : null;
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
    isOn: isOn && !!task && !task.threadId,
    agent: task ? (task.pick ?? {}) : null,
    size: task?.size,
    areModelsOpen: sheet === "models",
    onChange: (pick) => trySave({ pick }),
  });
  const { finishTask, finish } = useFinishTask(computer, {
    onAsk: () => onSheetChange("finish"),
  });

  // A thread of a task that was done long ago isn't in the list.
  const threads = lists.all.threads.filter((t) =>
    linked.some(({ id }) => id === t.id),
  );
  const thread = threads.find((t) => t.id === threadId) ?? null;
  const isMissing = threadId !== null && !thread && isOn;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once more after a new connection (`toldAt`)
  useEffect(() => {
    if (isMissing) loader.find(threadId).catch(() => {});
  }, [loader, isMissing, threadId, lists.toldAt]);
  const runsWith = useRunsWith(computer, thread);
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
      threads={threads}
      prompts={current.prompts}
      runsWith={runsWith}
      cannotChange={cannotChange}
      picks={picks}
      onSave={trySave}
      onStart={start}
      isStarting={isStarting}
      onStop={
        canStop
          ? (threadId) => {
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
