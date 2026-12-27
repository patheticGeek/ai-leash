import { folderName, taskLabel } from "@ai-leash/core/text";
import type { BoardEpic, NewTask, TaskStatus } from "@ai-leash/core/types";
import { NewTaskDialog as NewTaskDialogView } from "@ai-leash/ui/board";
import { useRef } from "react";
import { startTask } from "../../data/board";
import { host } from "../../lib/host";
import { TaskAgentFields } from "./AgentFields";

// Creates a task, and starts it with "Start it right away".
export default function NewTaskDialog({
  open,
  onOpenChange,
  projectId,
  projectRoot,
  epics,
  status,
  epicId,
  sharedCheckout,
  onStartFailed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // Undefined until the window has the project.
  projectId: string | undefined;
  projectRoot: string;
  epics: BoardEpic[];
  status?: TaskStatus;
  epicId?: string | null;
  sharedCheckout: boolean;
  // "Start it right away" failed after the task was created: the dialog
  // closes anyway (a retry would create it twice) and reports it here.
  onStartFailed: (message: string) => void;
}) {
  // What was asked for last, until it was made: asked again unchanged, as after
  // an error, it's the same task.
  const asked = useRef<{ taskId: string; what: string } | null>(null);

  async function create(fields: NewTask, startNow: boolean) {
    if (projectId === undefined) return;
    const params = { projectId, ...fields };
    const what = JSON.stringify(params);
    if (asked.current?.what !== what) {
      asked.current = { taskId: crypto.randomUUID(), what };
    }
    const { task } = await host.request("board.create_task", {
      taskId: asked.current.taskId,
      ...params,
    });
    asked.current = null;
    onOpenChange(false);
    if (startNow) {
      startTask(task.id).catch((err) =>
        onStartFailed(`${taskLabel(task.number)} was created: ${err}`),
      );
    }
  }

  return (
    <NewTaskDialogView
      open={open}
      onOpenChange={onOpenChange}
      projectName={folderName(projectRoot)}
      epics={epics}
      status={status}
      epicId={epicId}
      sharedCheckout={sharedCheckout}
      onCreate={create}
      renderAgentFields={(pick, onChange) => (
        <TaskAgentFields value={pick} onChange={onChange} />
      )}
    />
  );
}
