import { BOARDS, useTopic } from "@ai-leash/client/topics";
import type { BoardColumn } from "@ai-leash/core/board";
import { supports } from "@ai-leash/core/remote";
import { taskLabel, taskMentionText } from "@ai-leash/core/text";
import type {
  BoardTask,
  EpicPatch,
  TaskStatus,
  ThreadPick,
} from "@ai-leash/core/types";
import {
  BoardScreen,
  type BoardSheet,
  isOfTask,
  isOptionPage,
} from "@ai-leash/ui/mobile";
import { useToast } from "@ai-leash/ui/primitives";
import { useCallback, useEffect, useState } from "react";
import { whyNoActions, whyNoTerminals, whyNot } from "./access";
import { boardAccess, projectNameOfBoard } from "./boardAccess";
import { connectAgain, connectionOf } from "./connection";
import { mentionInDraft } from "./drafts";
import { explain } from "./errors";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink, HostLink } from "./link/hostLink";
import { prepareNewTask } from "./newTaskDraft";
import { openedProjectThread } from "./projectThread";
import { useActions } from "./useActions";
import { useBoard } from "./useBoard";
import { useBoardView } from "./useBoardView";
import { useDiffTool } from "./useDiff";
import { filesTool } from "./useFiles";
import { useFinishTask } from "./useFinishTask";
import { useFinishTasks } from "./useFinishTasks";
import { useGitTool } from "./useGit";
import type { ComputerLists } from "./useLists";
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
import { useTask } from "./useTask";
import { useTaskAgent } from "./useTaskAgent";

/** A project's board, of the computer the app is on. Key it by the project. */
export function Board({
  link,
  computer,
  current,
  lists,
  screen,
}: {
  link: HostLink;
  computer: ComputerHost;
  current: ComputerLink;
  lists: ComputerLists;
  screen: BoardScreenRef;
}) {
  const { boardOf: projectId, sheet, taskId } = screen;
  const { host, drafts } = computer;
  const showToast = useToast();
  const { isOn, isOldHost, cannotOpen, cannotChange } = boardAccess(current);
  const { view, ...column } = useBoardView(projectId);
  const { board, error, reload, moveTask } = useBoard(computer, projectId, {
    includeOlderDone: view.includeOlderDone,
    isOn,
  });
  // The real counts, once the board has more than a message holds.
  const boards = useTopic(
    computer.topics,
    BOARDS,
    isOn && board?.isCut && supports(current, "boards") ? {} : null,
  ).value;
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
  const openOnTask = (next: BoardSheet, task: BoardTask) => {
    const ref = { boardOf: projectId, sheet: next, taskId: task.id };
    // What the menu leads to takes its place.
    if (sheet) replaceScreen(ref);
    else openScreen(ref);
  };
  const go = (next: ThreadScreenRef | TaskScreenRef) => {
    if (sheet) replaceScreen(next);
    else openScreen(next);
  };
  const openTask = ({ id }: BoardTask) =>
    go({ taskId: id, projectId, sheet: null });
  const openThread = (threadId: string) =>
    go({ threadId, parentId: null, sheet: null });

  // Its card was deleted meanwhile, or an old address was opened.
  const isGone = board !== null && taskId !== undefined && !sheetTask;
  useEffect(() => {
    if (isGone && sheet) goBackFrom(whereIsIt(), sheetDepth());
  }, [isGone, sheet]);

  const { finishTask, finish } = useFinishTask(computer, {
    onAsk: (task) => {
      // Over the list of what there's to tidy up, which goes on after it.
      if (sheet !== "tidy") return openOnTask("finish", task);
      openScreen({ boardOf: projectId, sheet: "finish", taskId: task.id });
    },
  });
  const { askToFinish, finishTasks } = useFinishTasks(computer, {
    onAsk: () => openSheet("finish-tasks"),
    onError: (message) => {
      // It would be behind an epic's page.
      if (sheet) showToast({ type: "error", body: message });
      else setProblem({ title: "Couldn't check the tasks", message });
    },
  });

  const move = (
    task: BoardTask,
    status: TaskStatus,
    beforeId: string | null,
  ) => {
    setProblem(null);
    moveTask(task.id, { status: status as BoardColumn, beforeId }).catch((e) =>
      setProblem({ title: "Couldn't move the task", message: explain(e) }),
    );
  };

  function onMove(task: BoardTask, status: BoardColumn) {
    if (status === "done") return finishTask(task);
    onSheetChange(null, true);
    move(task, status, null);
  }

  const starting = useStarting({
    computer,
    sheet,
    task: sheetTask,
    version: board,
    isOn,
  });

  const projectThread =
    lists.all.threads.find((t) => t.isBoard && t.projectId === projectId) ??
    null;
  /** Made now, if there's none yet. */
  async function withProjectThread(use: (threadId: string) => void) {
    const place = whereIsIt();
    if (projectThread) return use(projectThread.id);
    setIsWorking(true);
    try {
      const id = await openedProjectThread(computer, lists, projectId);
      if (isStillAt(place)) use(id);
    } catch (e) {
      goBackFrom(place, sheetDepth());
      setProblem({
        title: "Couldn't open the project thread",
        message: explain(e),
      });
    }
    setIsWorking(false);
  }

  const diff = useDiffTool(computer, current, { projectId }, sheet === "tools");
  const git = useGitTool(computer, current, { projectId }, sheet === "tools");
  // Followed while the board is open: Tools' button says what runs.
  const { actions } = useActions(computer, current, { projectId }, isOn);
  const epics = useBoardWork(computer, projectId);
  const tidying = useBoardWork(computer, projectId);
  const canWrite =
    current.methods !== null &&
    whyNot(current, "threads.send", "write") === null;

  return (
    <BoardScreen
      connection={connectionOf(current)}
      projectName={projectNameOfBoard(lists, projectId)}
      board={board}
      counts={boards?.find((b) => b.projectId === projectId)}
      error={error}
      onReload={reload}
      cannotOpen={cannotOpen}
      cannotChange={cannotChange}
      {...column}
      view={view}
      workingThreads={Object.fromEntries(
        lists.all.threads
          .filter((t) => t.state === "running")
          .map(({ id, runningSince }) => [
            id,
            runningSince === undefined ? null : runningSince * 1000,
          ]),
      )}
      projectThread={projectThread}
      prompts={current.prompts}
      onOpenTask={openTask}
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
      onMentionTask={
        // An older computer doesn't know what's mentioned.
        supports(current, "board.find_task") &&
        canWrite &&
        // It may have to be made first.
        (projectThread || !cannotChange)
          ? (task) =>
              withProjectThread((id) => {
                const mention = taskMentionText(task.id);
                mentionInDraft(drafts, { threadId: id }, mention);
                openThread(id);
              })
          : undefined
      }
      onMove={onMove}
      onDrop={
        isOldHost ? undefined : (task) => finishTask(task, { isDropped: true })
      }
      onFinishTasks={isOldHost ? undefined : askToFinish}
      finishTasks={finishTasks}
      tidy={
        isOldHost
          ? undefined
          : {
              // Which counts as touching it.
              onKeep: ({ id }) =>
                void tidying.run(() =>
                  host.request("board.update_task", { taskId: id }),
                ),
              onMove: ({ id }, status) =>
                void tidying.run(() =>
                  moveTask(id, { status, beforeId: null }),
                ),
              onDrop: (task) =>
                finishTask(task, { isDropped: true, staysOpen: true }),
              onPark: ({ id }) =>
                void tidying.onUpdate(id, { isArchived: true }),
              // Back is to the list.
              onOpen: ({ id }) =>
                openScreen({ taskId: id, projectId, sheet: null }),
              isWorking: tidying.isWorking || finish.isWorking,
              error: tidying.error,
            }
      }
      onOpenProjectThread={() => withProjectThread(openThread)}
      git={git}
      diff={diff}
      files={filesTool(current, { projectId })}
      actionsTool={{
        actions,
        cannotOpen: whyNoActions(current),
        // In the sheet's place: Back is to the board.
        onOpen: () => replaceScreen({ actionsOf: { projectId }, sheet: null }),
      }}
      terminalsTool={{
        cannotOpen: whyNoTerminals(current),
        onOpen: () => replaceScreen({ terminalsOf: { projectId } }),
      }}
      starting={{
        ...starting,
        onStart: () =>
          starting.start((task, threadId, place) => {
            if (!starting.opensThread) {
              showToast({ body: `${taskLabel(task)} started.` });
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
  computer,
  sheet,
  task,
  version,
  isOn,
}: {
  computer: ComputerHost;
  sheet: BoardSheet | null;
  task: BoardTask | null;
  version: unknown;
  isOn: boolean;
}) {
  const isOpen = task !== null && (sheet === "start" || isOptionPage(sheet));
  const [picked, setPicked] = useState<ThreadPick>({});
  const [opensThread, setOpensThread] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Fresh choices every time it opens.
  useEffect(() => {
    if (isOpen) return;
    setPicked({});
    setError(null);
  }, [isOpen]);

  // A board leaves out what's set for its tasks.
  const details = useTask(computer, {
    taskId: isOpen ? task.id : null,
    version,
    isOn,
  });
  const isRead = details.task !== null;
  const picks = useTaskAgent({
    computer,
    isOn: isOpen && isOn,
    agent: isRead ? picked : null,
    saved: details.task?.pick ?? {},
    size: task?.size,
    areModelsOpen: sheet === "models",
    onChange: setPicked,
  });

  /** `place`: where it was asked for. */
  async function start(
    onStarted: (task: BoardTask, threadId: string, place: string) => void,
  ) {
    if (!task || !isRead || isStarting) return;
    const place = whereIsIt();
    setIsStarting(true);
    setError(null);
    try {
      const { thread } = await computer.host.request("board.start_task", {
        taskId: task.id,
        pick: picked,
      });
      onStarted(task, thread.id, place);
    } catch (e) {
      setError(explain(e));
    }
    setIsStarting(false);
  }

  return {
    picks: isRead
      ? picks
      : { ...picks, error: details.error, onReload: details.reload },
    opensThread,
    onOpensThreadChange: setOpensThread,
    isStarting,
    error,
    start,
  };
}

/** What's changed from a sheet that stays open, and says why it wasn't. */
function useBoardWork({ host }: ComputerHost, projectId: string) {
  const [isWorking, setIsWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(work: () => Promise<unknown>) {
    setIsWorking(true);
    setError(null);
    let why: string | null = null;
    try {
      await work();
    } catch (e) {
      why = explain(e);
    }
    setError(why);
    setIsWorking(false);
    return why === null;
  }
  return {
    run,
    isWorking,
    error,
    onCreate: (title: string) =>
      run(() => host.request("board.create_epic", { projectId, title })),
    onUpdate: (epicId: string, patch: EpicPatch) =>
      run(() => host.request("board.update_epic", { epicId, ...patch })),
    onDelete: (epicId: string) =>
      run(() => host.request("board.delete_epic", { epicId })),
  };
}
