import type { BoardTask, ThreadPick } from "@ai-leash/core/types";
import { StartTaskDialog as StartTaskDialogView } from "@ai-leash/ui/board";
import { startTask } from "../../data/board";
import { useAppStore } from "../../store";
import { StartAgentFields } from "./AgentFields";

// Starts a task with the agent picked there. Opened by a card's Start.
export default function StartTaskDialog({
  task,
  onClose,
}: {
  task: BoardTask | null;
  onClose: () => void;
}) {
  const openThread = useAppStore((s) => s.openThread);

  async function start(pick: ThreadPick, openAfter: boolean) {
    if (!task) return;
    const thread = await startTask(task.id, pick);
    onClose();
    if (openAfter) await openThread(thread.id);
  }

  return (
    <StartTaskDialogView
      task={task}
      onClose={onClose}
      onStart={start}
      renderAgentFields={(pick, onChange) => (
        <StartAgentFields
          task={{ size: task?.size, pick: task?.pick }}
          value={pick}
          onChange={onChange}
        />
      )}
    />
  );
}
