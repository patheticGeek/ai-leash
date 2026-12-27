import { resolveAgent } from "@ai-leash/core/board";
import type { Epic, Task } from "@ai-leash/core/types";
import { TaskDetailsDialog as TaskDetailsDialogView } from "@ai-leash/ui/board";
import { useEffect } from "react";
import { runningSinceMs, stopThread, useFoundThread } from "../../data/threads";
import { api } from "../../lib/tauriApi";
import { useCurrentGitBranch } from "../../lib/useCurrentGitBranch";
import { useAppStore } from "../../store";
import { useThreadStream } from "../thread/hooks/useThreadStream";
import { TaskAgentFields } from "./AgentFields";
import { startTaskWith } from "./startTaskWith";
import { useThreadAgent } from "./useThreadAgent";

// The last thing its thread's agent said.
function useLastReply(threadId: string | null) {
  const { entries, older } = useThreadStream(threadId);
  const reply = entries.findLast(
    (e) => e.kind === "text" && e.role === "assistant" && e.content.trim(),
  );
  const { hasMore, isLoading, error, onLoad } = older;
  const isFurtherUp = !reply && hasMore && !isLoading && !error;
  useEffect(() => {
    if (isFurtherUp) onLoad();
  });
  return reply?.kind === "text"
    ? { content: reply.content, createdAt: reply.time / 1000 }
    : null;
}

// Task details, with its thread's live state.
export default function TaskDetailsDialog({
  task,
  onClose,
  projectRoot,
  epics,
  sharedCheckout,
  onFinish,
}: {
  // The live task (from the board query); null when closed.
  task: Task | null;
  onClose: () => void;
  projectRoot: string;
  epics: Epic[];
  sharedCheckout: boolean;
  // Moving it to Done goes through here instead of a plain status change —
  // see `useFinishTask`.
  onFinish: (task: Task) => Promise<void>;
}) {
  const openThread = useAppStore((s) => s.openThread);
  const threadId = task?.threadId ?? null;
  // The thread of a task that was done long ago may not be loaded.
  const thread = useFoundThread(threadId)?.thread;
  const startedAtMs = runningSinceMs(thread);
  const lastReply = useLastReply(threadId);
  const agent = useThreadAgent(thread);
  const branch = useCurrentGitBranch(
    threadId && !sharedCheckout ? (thread?.worktreePath ?? projectRoot) : null,
  );

  if (!task) return null;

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
              lastReply,
              agent,
              branch,
            }
          : null
      }
      onSave={async (patch) => {
        await api.updateTask(task.id, patch);
      }}
      onFinish={() => onFinish(task)}
      onStart={async () => {
        await startTaskWith(task, resolveAgent(task.agent));
      }}
      onDelete={() => api.deleteTask(task.id)}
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
