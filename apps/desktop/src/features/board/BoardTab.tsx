import type { Task, TaskStatus } from "@ai-leash/core/types";
import {
  type BoardThreadDrag,
  BoardView,
  type TaskMove,
} from "@ai-leash/ui/board";
import { useState } from "react";
import { moveTask, useBoard } from "../../data/board";
import { useHasOpened } from "../../hooks/useHasOpened";
import { useWorkingThreads } from "../../lib/generatingQuery";
import { host } from "../../lib/hostApi";
import {
  endThreadDrag,
  moveThreadDrag,
  startThreadDrag,
} from "../../lib/threadDrop";
import { useCurrentGitBranch } from "../../lib/useCurrentGitBranch";
import { useAppStore } from "../../store";
import { useMentionThread } from "../thread/hooks/useMentionThread";
import BoardSettingsDialog from "./BoardSettingsDialog";
import EpicsDialog from "./EpicsDialog";
import NewTaskDialog from "./NewTaskDialog";
import StartTaskDialog from "./StartTaskDialog";
import TaskDetailsDialog from "./TaskDetailsDialog";
import { useBoardViewPrefs } from "./useBoardViewPrefs";
import { useCollapsedLanes } from "./useCollapsedLanes";
import { useFinishTask } from "./useFinishTask";

type Editing =
  | { kind: "details"; taskId: string }
  | { kind: "new"; status: TaskStatus; epicId: string | null };

// A dragged card's thread goes to the composers (`lib/threadDrop.ts`), which
// sit outside the board.
const threadDrag: BoardThreadDrag = {
  onStart: startThreadDrag,
  onMove: ({ x, y }) => moveThreadDrag(x, y),
  onEnd: (point) => endThreadDrag(point?.x, point?.y),
};

// A project's board, as its board thread's primary tab (titled Board in the
// strip — `TabStrip`): @ai-leash/ui's `BoardView` with the project's tasks,
// what's remembered about its layout, and the dialogs it opens. It can sit
// in the centre or the side panel; the view's own toolbar fits whichever
// width it gets.
export default function BoardTab({ projectRoot }: { projectRoot: string }) {
  const [prefs, setPrefs] = useBoardViewPrefs(projectRoot);
  const [collapsedLanes, toggleLane] = useCollapsedLanes(projectRoot);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [epicsOpen, setEpicsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [starting, setStarting] = useState<Task | null>(null);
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
  const mentionThread = useMentionThread();
  const { finish, dialog: finishDialog } = useFinishTask();
  const board = useBoard(projectRoot, prefs.includeOlderDone);
  // No branch: not a git repository (or a detached HEAD), so tasks share the
  // main checkout instead of getting worktrees.
  const sharedCheckout = useCurrentGitBranch(projectRoot) === null;
  const tasks = board?.tasks ?? [];
  const epics = board?.epics ?? [];
  const workingThreads = useWorkingThreads(
    tasks.flatMap((t) => (t.threadId ? [t.threadId] : [])),
  );

  function move(task: Task, { status, beforeId, epicId }: TaskMove) {
    setBoardError(null);
    if (epicId !== undefined) void host.board.updateTask(task.id, { epicId });
    // Into Done from elsewhere: finishing removes the task's worktree.
    const done =
      status === "done" && task.status !== "done"
        ? finish(task, beforeId)
        : moveTask(projectRoot, task.id, status, beforeId);
    done.catch((err) =>
      setBoardError({ title: "Couldn't move the task", message: String(err) }),
    );
  }

  return (
    <>
      <BoardView
        board={board}
        prefs={prefs}
        onPrefsChange={setPrefs}
        collapsedLanes={collapsedLanes}
        onToggleLane={toggleLane}
        workingThreads={workingThreads}
        error={boardError}
        onDismissError={() => setBoardError(null)}
        onOpenTask={(task) => setEditing({ kind: "details", taskId: task.id })}
        onStartTask={setStarting}
        onOpenThread={(threadId) => void openThread(threadId)}
        onMentionThread={mentionThread}
        onMoveTask={move}
        onNewTask={(at) => setEditing({ kind: "new", ...at })}
        onOpenEpics={() => setEpicsOpen(true)}
        onOpenSettings={
          sharedCheckout ? () => setSettingsOpen(true) : undefined
        }
        threadDrag={threadDrag}
      />
      {hasOpened.newTask && (
        <NewTaskDialog
          open={editing?.kind === "new"}
          onOpenChange={(open) => !open && setEditing(null)}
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
          task={
            editing?.kind === "details"
              ? (tasks.find((t) => t.id === editing.taskId) ?? null)
              : null
          }
          onClose={() => setEditing(null)}
          projectRoot={projectRoot}
          epics={epics}
          sharedCheckout={sharedCheckout}
          onFinish={(task) => finish(task, null)}
        />
      )}
      {hasOpened.start && (
        <StartTaskDialog task={starting} onClose={() => setStarting(null)} />
      )}
      {finishDialog}
      {hasOpened.settings && (
        <BoardSettingsDialog
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          projectRoot={projectRoot}
          board={board}
          sharedCheckout={sharedCheckout}
        />
      )}
      {hasOpened.epics && (
        <EpicsDialog
          open={epicsOpen}
          onOpenChange={setEpicsOpen}
          projectRoot={projectRoot}
          epics={epics}
        />
      )}
    </>
  );
}
