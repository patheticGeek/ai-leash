import type { FinishConfirmation, TaskStatus } from "@ai-leash/core/types";
import { losesWork, lossText } from "./finishLoss";
import type { ChecklistTask } from "./TaskChecklist";

// Several tasks to finish at once: what's said of them, there and on the phone.

export type ThreadLoss = Pick<
  FinishConfirmation,
  "uncommitted" | "unmergedCommits" | "threadsToCleanUp"
>;

export interface FinishableTask {
  id: string;
  number: number;
  label?: string;
  title: string;
  status: TaskStatus;
  // What finishing it would lose, or leave behind.
  loss?: ThreadLoss;
}

// What the thread that's marked as done itself left is said above them.
function warningOf(loss: ThreadLoss, threadLoss?: ThreadLoss) {
  const others = (loss.threadsToCleanUp ?? []).filter(
    (id) => !threadLoss?.threadsToCleanUp?.includes(id),
  );
  const parts = [
    ...(losesWork(loss) ? [`Its worktree has ${lossText(loss)}`] : []),
    ...(others.length > 0 ? ["Its thread left something to clean up"] : []),
  ];
  return parts.join(" · ") || undefined;
}

export const finishChecklist = (
  tasks: readonly FinishableTask[],
  // Names each one's column, where they aren't all from one.
  hasStatus: boolean,
  threadLoss?: ThreadLoss,
): ChecklistTask[] =>
  tasks.map(({ status, loss, ...task }) => ({
    ...task,
    status: hasStatus ? status : undefined,
    warning: loss && warningOf(loss, threadLoss),
  }));

// The thread's own worktree, which goes with it whatever is ticked.
export const threadLossTitle = (loss: ThreadLoss) =>
  `This thread's worktree has ${lossText(loss)}`;

export const worktreeNote = (
  tasks: readonly FinishableTask[],
  ticked: ReadonlySet<string>,
) =>
  tasks.some(({ id, loss }) => loss && losesWork(loss) && ticked.has(id))
    ? "Uncommitted changes are deleted with a worktree. Branches stay."
    : "Worktrees are removed. Branches stay.";

export const finishLabel = (count: number) =>
  `Finish ${count} ${count === 1 ? "task" : "tasks"}`;
