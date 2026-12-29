import type { HostClient } from "@ai-leash/core/host";
import type {
  FinishConfirmation,
  HostMethods,
  HostTopics,
  TaskStatus,
  Thread,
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

/** The tasks to offer when `thread` is marked done: those it works on that
 * aren't done, unless that's only the one it was started for, which is
 * finished with it anyway. */
export async function tasksOfThread(
  host: Host,
  { taskId: ownId, linkedTasks = [] }: Pick<Thread, "taskId" | "linkedTasks">,
): Promise<TaskToFinish[]> {
  if (linkedTasks.every(({ id }) => id === ownId)) return [];
  const answers = await Promise.all(
    linkedTasks.map(({ id }) => host.request("board.task", { taskId: id })),
  );
  const open = answers.flatMap(({ task }) =>
    task.status === "done" ? [] : [{ ...task, isLocked: task.id === ownId }],
  );
  if (open.every((task) => task.isLocked)) return [];
  return tasksToFinish(host, open);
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

/** A list of tasks to finish, and the thread that's marked done with them. */
export interface FinishList {
  tasks: TaskToFinish[];
  /** Left out once it's done, or when there's none. */
  threadId?: string;
}

/** Finishes the `picked` ones of a list, and its thread. Resolves to what's
 * left to ask about, as those that would lose something else by now.
 *
 * The thread goes first: what its own task would lose was already agreed to in
 * the list, and a refusal leaves the others as they are. */
export async function finishList(
  host: Host,
  { tasks, threadId }: FinishList,
  picked: readonly string[],
): Promise<FinishList> {
  const own = tasks.find((task) => task.isLocked);
  if (threadId !== undefined) {
    const result = await host.request("threads.set_done", {
      threadId,
      isDone: true,
      confirmedTaskId: own?.loss ? own.id : undefined,
    });
    if (result.outcome === "needs_confirmation") {
      const loss = result.confirmation;
      return {
        threadId,
        tasks: tasks.map((task) => (task === own ? { ...task, loss } : task)),
      };
    }
  }
  const left = await finishTasks(
    host,
    tasks.filter((task) => task !== own),
    picked.filter((id) => id !== own?.id),
  );
  return { tasks: left };
}
