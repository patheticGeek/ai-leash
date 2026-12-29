import { threadTitle } from "@ai-leash/core/text";
import { LinkedTasksDialog as LinkedTasksDialogView } from "@ai-leash/ui/board";
import { useBoard } from "../../data/board";
import { useThreadRow } from "../../data/threads";
import { host } from "../../lib/host";

// Which tasks a thread works on, from its project's board. Mounted while open.
export default function LinkedTasksDialog({
  threadId,
  onClose,
}: {
  threadId: string;
  onClose: () => void;
}) {
  const thread = useThreadRow(threadId);
  const board = useBoard(thread?.projectId, false);
  if (!thread) return null;
  return (
    <LinkedTasksDialogView
      threadTitle={threadTitle(thread)}
      linked={thread.linkedTasks ?? []}
      ownTaskId={thread.taskId}
      tasks={board?.tasks}
      onLink={async (taskId, isLinked) => {
        await host.request("threads.link_tasks", {
          threadId,
          link: isLinked ? [taskId] : [],
          unlink: isLinked ? [] : [taskId],
        });
      }}
      onClose={onClose}
    />
  );
}
