import type { BoardEpic } from "@ai-leash/core/types";
import { TaskDetailsDialog as TaskDetailsDialogView } from "@ai-leash/ui/board";
import { startTask, updateTask, useTask } from "../../data/board";
import { useBranchOf } from "../../data/projects";
import { runningSinceMs, stopThread, useFoundThread } from "../../data/threads";
import { host } from "../../lib/host";
import { useAppStore } from "../../store";
import { TaskAgentFields } from "./AgentFields";
import { useThreadAgent } from "./useThreadAgent";

// Task details, with its thread's live state.
export default function TaskDetailsDialog({
  taskId,
  onClose,
  projectRoot,
  epics,
  sharedCheckout,
  onFinish,
}: {
  // Null when closed.
  taskId: string | null;
  onClose: () => void;
  projectRoot: string;
  epics: BoardEpic[];
  sharedCheckout: boolean;
  // Moving it to Done goes through here instead of a plain status change —
  // see `useFinishTask`.
  onFinish: (taskId: string, isDropped: boolean) => Promise<void>;
}) {
  const openThread = useAppStore((s) => s.openThread);
  const task = useTask(taskId ?? undefined);
  const threadId = task?.threadId ?? null;
  // The thread of a task that was done long ago may not be loaded.
  const thread = useFoundThread(threadId)?.thread;
  const startedAtMs = runningSinceMs(thread);
  const agent = useThreadAgent(thread);
  const branch = useBranchOf(thread);

  if (!task || taskId === null) return null;

  return (
    <TaskDetailsDialogView
      task={task}
      onClose={onClose}
      projectRoot={projectRoot}
      epics={epics}
      sharedCheckout={sharedCheckout}
      thread={
        threadId
          ? {
              summary: thread,
              isWorking: startedAtMs !== null,
              startedAtMs,
              agent,
              // A shared one says nothing about this task.
              branch: sharedCheckout ? null : branch,
            }
          : null
      }
      onSave={(patch) => updateTask(taskId, patch)}
      onFinish={(isDropped) => onFinish(taskId, isDropped)}
      onStart={async () => {
        await startTask(taskId);
      }}
      onDelete={async () => {
        await host.request("board.delete_task", { taskId });
      }}
      onStop={() => {
        if (threadId) void stopThread(threadId);
      }}
      onOpenThread={() => {
        if (!threadId) return;
        onClose();
        void openThread(threadId);
      }}
      renderAgentFields={(value, onChange) => (
        <TaskAgentFields value={value} onChange={onChange} />
      )}
    />
  );
}
