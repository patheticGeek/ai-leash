import type { AgentDefaults, Task } from "@ai-leash/core/types";
import { StartTaskDialog as StartTaskDialogView } from "@ai-leash/ui/board";
import { useAppStore } from "../../store";
import { StartAgentFields } from "./AgentFields";
import { startTaskWith } from "./startTaskWith";

// Starts a task with the agent picked there. Opened by a card's Start.
export default function StartTaskDialog({
  task,
  onClose,
}: {
  task: Task | null;
  onClose: () => void;
}) {
  const openThread = useAppStore((s) => s.openThread);

  async function start(agent: AgentDefaults, openAfter: boolean) {
    if (!task) return;
    const threadId = await startTaskWith(task, agent);
    onClose();
    if (openAfter) await openThread(threadId);
  }

  return (
    <StartTaskDialogView
      task={task}
      onClose={onClose}
      onStart={start}
      renderAgentFields={(agent, onChange) => (
        <StartAgentFields value={agent} onChange={onChange} />
      )}
    />
  );
}
