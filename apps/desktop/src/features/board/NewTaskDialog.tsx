import { resolveAgent } from "@ai-leash/core/board";
import { folderName, taskLabel } from "@ai-leash/core/text";
import type { Epic, NewTask, TaskStatus } from "@ai-leash/core/types";
import { NewTaskDialog as NewTaskDialogView } from "@ai-leash/ui/board";
import { host } from "../../lib/hostApi";
import { TaskAgentFields } from "./AgentFields";
import { startTaskWith } from "./startTaskWith";

// Creates a task, and starts it with "Start it right away".
export default function NewTaskDialog({
  open,
  onOpenChange,
  projectRoot,
  epics,
  status,
  epicId,
  sharedCheckout,
  onStartFailed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectRoot: string;
  epics: Epic[];
  status?: TaskStatus;
  epicId?: string | null;
  sharedCheckout: boolean;
  // "Start it right away" failed after the task was created: the dialog
  // closes anyway (a retry would create it twice) and reports it here.
  onStartFailed: (message: string) => void;
}) {
  async function create(fields: NewTask, startNow: boolean) {
    const task = await host.board.createTask(projectRoot, fields);
    onOpenChange(false);
    if (startNow) {
      startTaskWith(task, resolveAgent(task.agent)).catch((err) =>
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
      renderAgentFields={(agent, onChange) => (
        <TaskAgentFields value={agent} onChange={onChange} />
      )}
    />
  );
}
