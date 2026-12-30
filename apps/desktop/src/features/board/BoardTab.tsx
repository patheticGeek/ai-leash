import type { BoardColumn } from "@ai-leash/core/board";
import { threadsOf } from "@ai-leash/core/board";
import type { BoardTask } from "@ai-leash/core/types";
import {
  type BoardTaskDrag,
  BoardView,
  type TaskMove,
  TidyUpDialog,
} from "@ai-leash/ui/board";
import { useEffect, useState } from "react";
import { loadTask, moveTask, updateTask, useBoard } from "../../data/board";
import { usePreference } from "../../data/preferences";
import { useProject } from "../../data/projects";
import { useWorkingThreads } from "../../data/threads";
import { useHasOpened } from "../../hooks/useHasOpened";
import { host } from "../../lib/host";
import {
  endMentionDrag,
  moveMentionDrag,
  startMentionDrag,
} from "../../lib/threadDrop";
import { useAppStore } from "../../store";
import { useMention } from "../thread/hooks/useMentionThread";
import BoardSettingsDialog from "./BoardSettingsDialog";
import EpicsDialog from "./EpicsDialog";
import NewTaskDialog from "./NewTaskDialog";
import StartTaskDialog from "./StartTaskDialog";
import TaskDetailsDialog from "./TaskDetailsDialog";
import { useBoardViewPrefs } from "./useBoardViewPrefs";
import { useCollapsedLanes } from "./useCollapsedLanes";
import { useFinishTask } from "./useFinishTask";

type Editing =
  // `isElsewhere`: the board doesn't show it, as it was done long ago.
  | { kind: "details"; taskId: string; isElsewhere?: boolean }
  | { kind: "new"; status: BoardColumn; epicId: string | null };

// A dragged card's task goes to the composers (`lib/threadDrop.ts`), which sit
// outside the board.
const taskDrag: BoardTaskDrag = {
  onStart: ({ id }) => startMentionDrag({ kind: "task", taskId: id }),
  onMove: ({ x, y }) => moveMentionDrag(x, y),
  onEnd: (point) => endMentionDrag(point?.x, point?.y),
};

// A project's board, as its board thread's primary tab (titled Board in the
// strip — `TabStrip`): @ai-leash/ui's `BoardView` with the project's tasks,
// what's remembered about its layout, and the dialogs it opens. It can sit
// in the centre or the side panel; the view's own toolbar fits whichever
// width it gets.
export default function BoardTab({ projectRoot }: { projectRoot: string }) {
  const [prefs, setPrefs] = useBoardViewPrefs(projectRoot);
  const hasToolNames = usePreference("boardToolNames");
  const [collapsedLanes, toggleLane] = useCollapsedLanes(projectRoot);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [epicsOpen, setEpicsOpen] = useState(false);
  const [tidyOpen, setTidyOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [starting, setStarting] = useState<BoardTask | null>(null);
  // The dialogs mount when first opened (`useHasOpened`).
  const hasOpened = {
    newTask: useHasOpened(editing?.kind === "new"),
    details: useHasOpened(editing?.kind === "details"),
    start: useHasOpened(starting !== null),
    settings: useHasOpened(settingsOpen),
    epics: useHasOpened(epicsOpen),
  };
  const [boardError, setBoardError] = useState<{
    title: string;
    message: string;
  } | null>(null);
  const openThread = useAppStore((s) => s.openThread);
  const mention = useMention();
  const { finish, finishTasks, dialog: finishDialog } = useFinishTask();
  const projectId = useProject(projectRoot)?.id;
  const board = useBoard(projectId, prefs.includeOlderDone);
  const sharedCheckout = board?.isSharedCheckout ?? false;
  const tasks = board?.tasks ?? [];
  const epics = board?.epics ?? [];
  const workingThreads = useWorkingThreads(
    tasks.flatMap((t) => threadsOf(t).map(({ id }) => id)),
  );

  const failed = (title: string) => (err: unknown) =>
    setBoardError({ title, message: String(err) });

  function move(task: BoardTask, to: TaskMove) {
    if (projectId === undefined) return;
    setBoardError(null);
    // Into Done from elsewhere: finishing removes the task's worktree.
    const isFinished = to.status === "done" && task.status !== "done";
    const moved = isFinished
      ? finish(task.id, to)
      : moveTask(projectId, task.id, to);
    moved.catch(failed("Couldn't move the task"));
  }

  async function askToFinish(list: BoardTask[], subtitle: string) {
    setBoardError(null);
    await finishTasks(list, subtitle).catch(failed("Couldn't check the tasks"));
  }

  // What the board leaves out of its tasks is asked for before a dialog opens
  // with it.
  function withTask(id: string, open: (task: BoardTask) => void) {
    setBoardError(null);
    loadTask(id).then(open, failed("Couldn't open the task"));
  }

  const openDetails = (taskId: string) =>
    withTask(taskId, () => setEditing({ kind: "details", taskId }));

  // A task that was asked for from elsewhere (a thread's hover card).
  const taskToOpen = useAppStore((s) =>
    s.taskToOpen?.projectRoot === projectRoot ? s.taskToOpen.taskId : null,
  );
  const isLoaded = board !== undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per task that's asked for
  useEffect(() => {
    if (!taskToOpen || !isLoaded) return;
    useAppStore.setState({ taskToOpen: null });
    withTask(taskToOpen, () =>
      setEditing({
        kind: "details",
        taskId: taskToOpen,
        isElsewhere: !tasks.some((t) => t.id === taskToOpen),
      }),
    );
  }, [taskToOpen, isLoaded]);

  return (
    <>
      <BoardView
        board={board}
        prefs={prefs}
        onPrefsChange={setPrefs}
        hasToolNames={hasToolNames}
        collapsedLanes={collapsedLanes}
        onToggleLane={toggleLane}
        workingThreads={workingThreads}
        error={boardError}
        onDismissError={() => setBoardError(null)}
        onOpenTask={({ id }) => openDetails(id)}
        onStartTask={({ id }) => withTask(id, setStarting)}
        onOpenThread={(threadId) => void openThread(threadId)}
        onMentionTask={({ id }) => mention({ kind: "task", taskId: id })}
        onMoveTask={move}
        onNewTask={(at) => setEditing({ kind: "new", ...at })}
        onFinishTasks={(tasks) => askToFinish(tasks, "In Review")}
        onOpenEpics={() => setEpicsOpen(true)}
        onTidyUp={() => setTidyOpen(true)}
        onOpenSettings={
          sharedCheckout ? () => setSettingsOpen(true) : undefined
        }
        taskDrag={taskDrag}
      />
      {hasOpened.newTask && (
        <NewTaskDialog
          open={editing?.kind === "new"}
          onOpenChange={(open) => !open && setEditing(null)}
          projectId={projectId}
          projectRoot={projectRoot}
          epics={epics}
          status={editing?.kind === "new" ? editing.status : undefined}
          epicId={editing?.kind === "new" ? editing.epicId : undefined}
          sharedCheckout={sharedCheckout}
          onStartFailed={(message) =>
            setBoardError({ title: "Couldn't start the task", message })
          }
        />
      )}
      {hasOpened.details && (
        <TaskDetailsDialog
          taskId={
            // Not one that was deleted meanwhile.
            editing?.kind === "details" &&
            (editing.isElsewhere || tasks.some((t) => t.id === editing.taskId))
              ? editing.taskId
              : null
          }
          onClose={() => setEditing(null)}
          projectRoot={projectRoot}
          epics={epics}
          sharedCheckout={sharedCheckout}
          onFinish={(taskId, isDropped) => finish(taskId, { isDropped })}
        />
      )}
      {hasOpened.start && (
        <StartTaskDialog task={starting} onClose={() => setStarting(null)} />
      )}
      {hasOpened.settings && (
        <BoardSettingsDialog
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          projectId={projectId}
          board={board}
          sharedCheckout={sharedCheckout}
        />
      )}
      {hasOpened.epics && (
        <EpicsDialog
          open={epicsOpen}
          onOpenChange={setEpicsOpen}
          projectId={projectId}
          epics={epics}
          tasks={tasks}
          onFinishTasks={(epic, list) => askToFinish(list, epic.title)}
          onShowOnly={(epicFilter) => {
            setPrefs({ epicFilter });
            setEpicsOpen(false);
          }}
          onNewTask={(epicId) =>
            setEditing({ kind: "new", status: "todo", epicId })
          }
        />
      )}
      {tidyOpen && projectId !== undefined && (
        <TidyUpDialog
          board={board}
          onClose={() => setTidyOpen(false)}
          onKeep={({ id }) => updateTask(id, {})}
          onMove={({ id }, status) =>
            moveTask(projectId, id, { status, beforeId: null })
          }
          onDrop={({ id }) => finish(id, { isDropped: true })}
          onPark={async ({ id }) => {
            await host.request("board.update_epic", {
              epicId: id,
              isArchived: true,
            });
          }}
          onOpenTask={({ id }) => openDetails(id)}
        />
      )}
      {finishDialog}
    </>
  );
}
