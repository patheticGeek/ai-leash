import { useBoard } from "@ai-leash/client/board";
import { resolveAgent } from "@ai-leash/core/board";
import { taskLabel, threadMentionText } from "@ai-leash/core/text";
import type { Task, TaskAgentSettings, TaskStatus } from "@ai-leash/core/types";
import {
  BoardScreen,
  type BoardSheet,
  isOfTask,
  isOptionPage,
} from "@ai-leash/ui/mobile";
import { useToast } from "@ai-leash/ui/primitives";
import { useCallback, useEffect, useState } from "react";
import { whyNot } from "./access";
import { boardAccess, projectNameOf } from "./boardAccess";
import { connectAgain, connectionOf } from "./connection";
import { mentionInDraft } from "./drafts";
import { isUncertain, messageOf } from "./errors";
import type { ThreadHost } from "./host/threadHosts";
import type { ComputerLink, HostLink } from "./link/hostLink";
import { prepareNewTask } from "./newTaskDraft";
import { useAnswer } from "./useAnswer";
import { useBoardView } from "./useBoardView";
import { useDiffTool } from "./useDiff";
import { filesTool } from "./useFiles";
import { useFinishTask } from "./useFinishTask";
import { useGitTool } from "./useGit";
import {
  type BoardScreenRef,
  goBack,
  goBackFrom,
  isStillAt,
  openScreen,
  replaceScreen,
  sheetDepth,
  type TaskScreenRef,
  type ThreadScreenRef,
  useSheet,
  whereIsIt,
} from "./useScreen";
import { useTaskAgent } from "./useTaskAgent";

/** A project's board, of the computer the app is on. Key it by the project. */
export function Board({
  link,
  host,
  current,
  screen,
}: {
  link: HostLink;
  host: ThreadHost;
  current: ComputerLink;
  screen: BoardScreenRef;
}) {
  const { boardOf: projectId, sheet, taskId } = screen;
  const { api } = host;
  const showToast = useToast();
  const { isOn, cannotOpen, cannotChange } = boardAccess(current);
  const { view, ...column } = useBoardView(projectId);
  const { board, error, reload, moveTask } = useBoard(api, projectId, {
    includeOlderDone: view.includeOlderDone,
    isOn,
  });
  const [problem, setProblem] = useState<{
    title: string;
    message: string;
  } | null>(null);
  const [isWorking, setIsWorking] = useState(false);
  const sheetTask = board?.tasks.find((t) => t.id === taskId) ?? null;

  const openSheet = useCallback(
    (next: BoardSheet) => {
      openScreen({
        boardOf: projectId,
        sheet: next,
        ...(isOfTask(next) && taskId ? { taskId } : {}),
      });
    },
    [projectId, taskId],
  );
  const onSheetChange = useSheet(sheet, openSheet);
  const openOnTask = (next: BoardSheet, task: Task) => {
    const ref = { boardOf: projectId, sheet: next, taskId: task.id };
    // What the menu leads to takes its place.
    if (sheet) replaceScreen(ref);
    else openScreen(ref);
  };
  const go = (next: ThreadScreenRef | TaskScreenRef) => {
    if (sheet) replaceScreen(next);
    else openScreen(next);
  };
  const openThread = (threadId: string) =>
    go({ threadId, parentId: null, sheet: null });

  // Its card was deleted meanwhile, or an old address was opened.
  const isGone = board !== null && taskId !== undefined && !sheetTask;
  useEffect(() => {
    if (isGone && sheet) goBackFrom(whereIsIt(), sheetDepth());
  }, [isGone, sheet]);

  const { finishTask, finish } = useFinishTask(host, {
    onAsk: (task) => openOnTask("finish", task),
  });

  const move = (task: Task, status: TaskStatus, beforeId: string | null) => {
    setProblem(null);
    moveTask(task.id, status, beforeId).catch((e) =>
      setProblem({ title: "Couldn't move the task", message: messageOf(e) }),
    );
  };
  function onMove(task: Task, status: TaskStatus) {
    if (status === "done") return finishTask(task);
    onSheetChange(null, true);
    move(task, status, null);
  }
  const starting = useStarting({
    host,
    projectId,
    sheet,
    task: sheetTask,
    isOn,
  });

  const projectThread =
    current.threads.find((t) => t.isBoard && t.projectId === projectId) ?? null;
  /** Made now, if there's none yet. */
  async function withProjectThread(use: (threadId: string) => void) {
    const place = whereIsIt();
    if (projectThread) return use(projectThread.id);
    setIsWorking(true);
    try {
      const threadId = await api.board.openProjectThread(projectId);
      if (isStillAt(place)) use(threadId);
    } catch (e) {
      goBackFrom(place, sheetDepth());
      setProblem({
        title: "Couldn't open the project thread",
        message: messageOf(e),
      });
    }
    setIsWorking(false);
  }

  const diff = useDiffTool(host, current, { projectId }, sheet === "tools");
  const git = useGitTool(host, current, { projectId }, sheet === "tools");
  const epics = useEpicActions(host, projectId);
  const canWrite =
    current.features !== null && whyNot(current, "compose", "write") === null;

  return (
    <BoardScreen
      connection={connectionOf(current)}
      projectName={projectNameOf(current, projectId)}
      board={board}
      error={error}
      onReload={reload}
      cannotOpen={cannotOpen}
      cannotChange={cannotChange}
      {...column}
      view={view}
      workingThreads={Object.fromEntries(
        current.threads
          .filter((t) => t.state === "running")
          .map(({ id, runningSince }) => [
            id,
            runningSince === null ? null : runningSince * 1000,
          ]),
      )}
      projectThread={projectThread}
      prompts={current.prompts}
      onOpenTask={({ id }) => go({ taskId: id, projectId, sheet: null })}
      onOpenThread={openThread}
      onNewTask={(at) => {
        prepareNewTask(current.id, projectId, at);
        openScreen({ newTaskIn: projectId, sheet: null });
      }}
      onReorder={(task, beforeId) => move(task, task.status, beforeId)}
      problem={problem}
      onDismissProblem={() => setProblem(null)}
      sheet={sheet}
      onSheetChange={onSheetChange}
      sheetTask={sheetTask}
      onOpenMenu={(task) => openOnTask("card", task)}
      onAskStart={(task) => openOnTask("start", task)}
      onMentionThread={
        // It may have to be made first.
        canWrite && (projectThread || !cannotChange)
          ? (threadId) =>
              withProjectThread((id) => {
                mentionInDraft(
                  { drafts: host.drafts, of: { threadId: id } },
                  threadMentionText(threadId),
                );
                openThread(id);
              })
          : undefined
      }
      onMove={onMove}
      onOpenProjectThread={() => withProjectThread(openThread)}
      git={git}
      diff={diff}
      files={filesTool(current, { projectId })}
      starting={{
        ...starting,
        onStart: () =>
          starting.start((task, threadId, place) => {
            if (!starting.opensThread) {
              showToast({ body: `${taskLabel(task.number)} started.` });
              goBackFrom(place, sheetDepth());
            } else if (isStillAt(place)) {
              replaceScreen({ threadId, parentId: null, sheet: null });
            }
          }),
      }}
      finish={finish}
      epics={epics}
      isWorking={isWorking || finish.isWorking}
      onBack={goBack}
      onRetry={link.retryNow}
      onConnect={() => connectAgain(link, current)}
    />
  );
}

/** What a card's Start asks, beginning with what's set for the task. */
function useStarting({
  host,
  projectId,
  sheet,
  task,
  isOn,
}: {
  host: ThreadHost;
  projectId: string;
  sheet: BoardSheet | null;
  task: Task | null;
  isOn: boolean;
}) {
  const isOpen = task !== null && (sheet === "start" || isOptionPage(sheet));
  const taskId = task?.id ?? "";
  const [picked, setPicked] = useState<TaskAgentSettings | null>(null);
  const [opensThread, setOpensThread] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Fresh choices every time it opens.
  useEffect(() => {
    if (isOpen) return;
    setPicked(null);
    setError(null);
  }, [isOpen]);

  // A board leaves out what's set for its tasks.
  const { tasks } = host;
  const ask = useCallback(
    () => tasks.load(projectId, taskId),
    [tasks, projectId, taskId],
  );
  const details = useAnswer(taskId, isOpen && isOn ? ask : null);
  const agent = picked ?? details.answer?.task.agent ?? null;
  const picks = useTaskAgent({
    host,
    isOn: isOpen && isOn,
    agent,
    size: task?.size ?? null,
    areModelsOpen: sheet === "models",
    onChange: setPicked,
  });

  /** `place`: where it was asked for. */
  async function start(
    onStarted: (task: Task, threadId: string, place: string) => void,
  ) {
    if (!task || !agent || isStarting) return;
    const place = whereIsIt();
    setIsStarting(true);
    setError(null);
    try {
      const threadId = await host.api.board.startTask(
        task.id,
        resolveAgent(agent),
      );
      onStarted(task, threadId, place);
    } catch (e) {
      setError(
        isUncertain(e)
          ? `${messageOf(e)} It may have started all the same.`
          : messageOf(e),
      );
    }
    setIsStarting(false);
  }

  return {
    picks: agent
      ? picks
      : { ...picks, error: details.error, onReload: details.reload },
    opensThread,
    onOpensThreadChange: setOpensThread,
    isStarting,
    error,
    start,
  };
}

function useEpicActions({ api }: ThreadHost, projectId: string) {
  const [isWorking, setIsWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(work: () => Promise<unknown>) {
    setIsWorking(true);
    setError(null);
    let why: string | null = null;
    try {
      await work();
    } catch (e) {
      why = messageOf(e);
    }
    setError(why);
    setIsWorking(false);
    return why === null;
  }
  const { board } = api;
  return {
    isWorking,
    error,
    onCreate: (title: string) =>
      run(() => board.createEpic(projectId, { title })),
    onUpdate: (epicId: string, patch: Parameters<typeof board.updateEpic>[1]) =>
      run(() => board.updateEpic(epicId, patch)),
    onDelete: (epicId: string) => run(() => board.deleteEpic(epicId)),
  };
}
