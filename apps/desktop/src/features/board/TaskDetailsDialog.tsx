import { resolveAgent } from "@ai-leash/core/board";
import type { Epic, Task } from "@ai-leash/core/types";
import { TaskDetailsDialog as TaskDetailsDialogView } from "@ai-leash/ui/board";
import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { qk } from "../../data/keys";
import { useThreadSummary } from "../../data/threads";
import { useGenerating } from "../../lib/generatingQuery";
import { host } from "../../lib/hostApi";
import { api } from "../../lib/tauriApi";
import { useCurrentGitBranch } from "../../lib/useCurrentGitBranch";
import { useAppStore } from "../../store";
import { TaskAgentFields } from "./AgentFields";
import { startTaskWith } from "./startTaskWith";
import { useThreadAgent } from "./useThreadAgent";

// The last thing its thread's agent said, re-read whenever a turn ends.
function useLastReply(threadId: string | null, isWorking: boolean) {
  const query = useQuery({
    queryKey: qk.taskLastReply(threadId ?? ""),
    queryFn: async () => {
      const { messages } = await host.threads.loadHistory(threadId ?? "");
      for (let i = messages.length - 1; i >= 0; i--) {
        const m = messages[i];
        if (m.role === "assistant" && m.content.trim()) return m;
      }
      return null;
    },
    enabled: threadId !== null,
    staleTime: 0,
  });
  const { refetch } = query;
  // biome-ignore lint/correctness/useExhaustiveDependencies: refetch on each turn's end
  useEffect(() => {
    if (threadId && !isWorking) void refetch();
  }, [isWorking]);
  return query.data ?? null;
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
  const thread = useThreadSummary(threadId);
  const { active, startedAtMs } = useGenerating(threadId ?? "");
  const lastReply = useLastReply(threadId, active);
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
              isWorking: active,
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
        if (threadId) void host.compose.stop(threadId);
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
