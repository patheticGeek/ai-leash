import type { HostClient } from "@ai-leash/core/host";
import type {
  FinishConfirmation,
  HostMethods,
  HostTopics,
  TaskStatus,
} from "@ai-leash/core/types";

type Host = HostClient<HostMethods, HostTopics>;

/** A task that could be finished with others: its worktree goes with it. */
export interface TaskToFinish {
  id: string;
  number: number;
  label?: string;
  title: string;
  status: TaskStatus;
  /** What its worktree has that would be lost, or left on a branch. */
  loss?: FinishConfirmation;
  /** Finished whatever is picked: the task a thread was started for. */
  isLocked?: boolean;
}

const lossOf = (losses: readonly FinishConfirmation[], id: string) =>
  losses.find((loss) => loss.taskId === id);

/** Those of `tasks` that aren't done, with what finishing each would lose. */
export async function tasksToFinish(
  host: Host,
  tasks: readonly TaskToFinish[],
): Promise<TaskToFinish[]> {
  const open = tasks.filter((task) => task.status !== "done");
  if (open.length === 0) return [];
  const { confirmations } = await host.request("board.check_finish", {
    taskIds: open.map((task) => task.id),
  });
  return open.map((task) => ({
    ...task,
    loss: lossOf(confirmations, task.id),
  }));
}

/** Which of them are picked to begin with: what's being worked on or waits for
 * review, but nothing that would lose work. */
export const pickedToFinish = (tasks: readonly TaskToFinish[]): string[] =>
  tasks
    .filter(
      ({ status, loss, isLocked }) =>
        isLocked ||
        (!loss && (status === "in_progress" || status === "review")),
    )
    .map((task) => task.id);

/** Finishes the `picked` ones, and what they were said to lose with them.
 * Resolves to those that would lose something else by now, and so weren't. */
export async function finishTasks(
  host: Host,
  tasks: readonly TaskToFinish[],
  picked: readonly string[],
): Promise<TaskToFinish[]> {
  if (picked.length === 0) return [];
  const { confirmations } = await host.request("board.finish_tasks", {
    taskIds: [...picked],
    confirmedTaskIds: tasks
      .filter((task) => task.loss && picked.includes(task.id))
      .map((task) => task.id),
  });
  return tasks.flatMap((task) => {
    const loss = lossOf(confirmations, task.id);
    return loss ? [{ ...task, loss }] : [];
  });
}
