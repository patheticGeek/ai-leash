import { threadsOf } from "@ai-leash/core/board";
import type { BoardEpic } from "@ai-leash/core/types";
import { TaskDetailsDialog as TaskDetailsDialogView } from "@ai-leash/ui/board";
import { startTask, updateTask, useTask } from "../../data/board";
import { useBranchOf } from "../../data/projects";
import { stopThread, useFoundThread, useThreadRows } from "../../data/threads";
import { host } from "../../lib/host";
import { useAppStore } from "../../store";
import { TaskAgentFields } from "./AgentFields";
import { useThreadAgent } from "./useThreadAgent";

// Task details, with its threads' live state.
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
  const linked = task ? threadsOf(task) : [];
  const rows = useThreadRows(linked.map(({ id }) => id));
  const threadId = linked.length === 1 ? linked[0].id : null;
  // One that was done long ago may not be loaded.
  const thread = useFoundThread(threadId)?.thread;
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
      threads={linked.map((one, i) => ({
        thread: one,
        summary: rows[i] ?? (one.id === threadId ? thread : undefined),
      }))}
      setup={
        threadId
          ? {
              agent,
              worktreePath: thread?.worktreePath ?? null,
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
      onStop={(id) => void stopThread(id)}
      onOpenThread={(id) => {
        onClose();
        void openThread(id);
      }}
      renderAgentFields={(value, onChange) => (
        <TaskAgentFields value={value} onChange={onChange} />
      )}
    />
  );
}
