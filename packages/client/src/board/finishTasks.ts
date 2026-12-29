import { threadsToCleanUp } from "@ai-leash/core/board";
import type { HostClient } from "@ai-leash/core/host";
import { CLEANUP_REQUEST } from "@ai-leash/core/text";
import type {
  FinishConfirmation,
  HostMethods,
  HostTopics,
  PickedWorktrees,
  SetDoneResult,
  TaskStatus,
  Thread,
} from "@ai-leash/core/types";

type Host = HostClient<HostMethods, HostTopics>;

/** What finishing a task or a thread would lose or leave behind. */
export type UnfinishedWork = Partial<FinishConfirmation> &
  Pick<FinishConfirmation, "uncommitted" | "unmergedCommits"> & {
    /** The thread's worktree, which wasn't made for it: what becomes of it is
     * asked before anything else. */
    askedWorktree?: { path: string; branch?: string };
    /** What the user said to the questions before this one. */
    said?: { worktree?: PickedWorktrees; leavesCleanup?: boolean };
  };

/** What a thread with something to clean up would leave behind. */
export const leftBehind = ({
  id,
  needsCleanup,
}: Pick<Thread, "id" | "needsCleanup">): UnfinishedWork | undefined =>
  needsCleanup
    ? { threadsToCleanUp: [id], uncommitted: [], unmergedCommits: [] }
    : undefined;

/** What the user has to agree to before `threadId`, or a task, is done. Null
 * once it is. `before`: what they agreed to so far. */
export function unfinishedWork(
  result: SetDoneResult,
  threadId?: string,
  before?: UnfinishedWork | null,
): UnfinishedWork | null {
  const work = askedOf(result, threadId);
  const { confirmedCleanup, pickedWorktree } = agreedTo(before);
  if (!work || (!confirmedCleanup && pickedWorktree === "ask")) return work;
  const said = { worktree: pickedWorktree, leavesCleanup: confirmedCleanup };
  return { ...work, said };
}

function askedOf(
  result: SetDoneResult,
  threadId?: string,
): UnfinishedWork | null {
  if (result.outcome === "asks_worktree") {
    const { path, branch } = result;
    const askedWorktree = { path, branch };
    return { uncommitted: [], unmergedCommits: [], askedWorktree };
  }
  if (result.outcome === "needs_confirmation") return result.confirmation;
  if (result.outcome === "loses_work") {
    const { uncommitted, unmergedCommits, needsCleanup } = result;
    const left = threadId && leftBehind({ id: threadId, needsCleanup });
    return { ...left, uncommitted, unmergedCommits };
  }
  if (result.outcome !== "needs_cleanup" || !threadId) return null;
  return leftBehind({ id: threadId, needsCleanup: true }) ?? null;
}

/** What says that the user agreed to it. Nothing yet: they can be asked. */
export const agreedTo = (work?: UnfinishedWork | null) => ({
  confirmedTaskId: work?.taskId,
  confirmedCleanup:
    !!work?.threadsToCleanUp?.length || !!work?.said?.leavesCleanup,
  confirmedLoss: !!(work?.uncommitted.length || work?.unmergedCommits.length),
  pickedWorktree: work?.said?.worktree ?? "ask",
});

/** `asked` once the user said what becomes of the worktree. `isEveryTime`:
 * they don't want to be asked again. */
export async function answerWorktree(
  host: Host,
  asked: UnfinishedWork,
  isRemoved: boolean,
  isEveryTime: boolean,
): Promise<UnfinishedWork> {
  const worktree = isRemoved ? "remove" : "keep";
  if (isEveryTime) {
    await host.request("preferences.update", { pickedWorktrees: worktree });
  }
  const { askedWorktree: _, said, ...rest } = asked;
  return { ...rest, said: { ...said, worktree } };
}

/** Has the agents of these threads clean up what they left behind. */
export async function askToCleanUp(
  host: Host,
  threadIds: readonly string[],
  newId: () => string,
): Promise<void> {
  const text = CLEANUP_REQUEST;
  for (const threadId of threadIds) {
    await host.request("threads.send", { threadId, clientId: newId(), text });
  }
}

/** A task that could be finished with others: its worktree goes with it. */
export interface TaskToFinish {
  id: string;
  number: number;
  label?: string;
  title: string;
  status: TaskStatus;
  /** What its worktree has that would be lost, or left on a branch, and
   * whether its threads have something to clean up. */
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
 * review, but nothing that would lose work or leave something behind. */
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
  /** What marking the thread as done would lose or leave behind, whatever is
   * picked. The user goes ahead with it by finishing the list again. */
  threadLoss?: UnfinishedWork;
}

/** Has the agents clean up what a list's thread and tasks would leave behind.
 * Those aren't finished then. Resolves to what's left of the list, null if
 * nothing is. */
export async function askListToCleanUp(
  host: Host,
  list: FinishList,
  newId: () => string,
): Promise<FinishList | null> {
  const { tasks, threadId, threadLoss } = list;
  const asked = threadsToCleanUp(tasks, threadLoss);
  await askToCleanUp(host, asked, newId);
  if (threadId !== undefined && asked.includes(threadId)) return null;
  const left = tasks.filter((task) => !task.loss?.threadsToCleanUp?.length);
  if (threadId === undefined && left.length === 0) return null;
  return { ...list, tasks: left };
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
      ...agreedTo(threadLoss),
    });
    const work = unfinishedWork(result, threadId, threadLoss);
    if (work) {
      return { threadId, tasks, threadLoss: work };
    }
  }
  return { tasks: await finishTasks(host, tasks, picked) };
}

/** What marks a list's thread as done, once more when it would lose work. */
export const markDoneLabel = ({ threadLoss }: FinishList) =>
  threadLoss?.threadsToCleanUp?.length || agreedTo(threadLoss).confirmedLoss
    ? "Mark as done anyway"
    : "Mark as done";
