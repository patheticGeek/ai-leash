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
 * aren't. */
export async function tasksOfThread(
  host: Host,
  { linkedTasks = [] }: Pick<Thread, "linkedTasks">,
): Promise<TaskToFinish[]> {
  const answers = await Promise.all(
    linkedTasks.map(({ id }) => host.request("board.task", { taskId: id })),
  );
  return answers.flatMap(({ task }) => (task.status === "done" ? [] : [task]));
}

/** Which of them are picked to begin with: what's being worked on or waits for
 * review, but nothing that would lose work. */
export const pickedToFinish = (tasks: readonly TaskToFinish[]): string[] =>
  tasks
    .filter(
      ({ status, loss }) =>
        !loss && (status === "in_progress" || status === "review"),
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
  /** What the thread's own worktree has, which goes with it whatever is picked.
   * The user goes ahead with it by finishing the list again. */
  threadLoss?: FinishConfirmation;
}

/** Finishes the `picked` ones of a list, and its thread. Resolves to what's
 * left to ask about, as those that would lose something else by now.
 *
 * The thread goes first: a refusal leaves its tasks as they are. */
export async function finishList(
  host: Host,
  { tasks, threadId, threadLoss }: FinishList,
  picked: readonly string[],
): Promise<FinishList> {
  if (threadId !== undefined) {
    const result = await host.request("threads.set_done", {
      threadId,
      isDone: true,
      isOnlyThread: true,
      confirmedTaskId: threadLoss?.taskId,
    });
    if (result.outcome === "needs_confirmation") {
      return { threadId, tasks, threadLoss: result.confirmation };
    }
  }
  return { tasks: await finishTasks(host, tasks, picked) };
}

/** What marks a list's thread as done, once more when it would lose work. */
export const markDoneLabel = ({ threadLoss }: FinishList) =>
  threadLoss ? "Mark as done anyway" : "Mark as done";
