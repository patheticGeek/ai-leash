import type { FinishConfirmation, TaskStatus } from "@ai-leash/core/types";
import { lossText } from "./finishLoss";
import type { ChecklistTask } from "./TaskChecklist";

// Several tasks to finish at once: what's said of them, there and on the phone.

export interface FinishableTask {
  id: string;
  number: number;
  label?: string;
  title: string;
  status: TaskStatus;
  // What finishing it would lose.
  loss?: Pick<FinishConfirmation, "uncommitted" | "unmergedCommits">;
}

export const finishChecklist = (
  tasks: readonly FinishableTask[],
  // Names each one's column, where they aren't all from one.
  hasStatus: boolean,
): ChecklistTask[] =>
  tasks.map(({ status, loss, ...task }) => ({
    ...task,
    status: hasStatus ? status : undefined,
    warning: loss && `Its worktree has ${lossText(loss)}`,
  }));

// The thread's own worktree, which goes with it whatever is ticked.
export const threadLossTitle = (loss: ThreadLoss) =>
  `This thread's worktree has ${lossText(loss)}`;

export type ThreadLoss = Pick<
  FinishConfirmation,
  "uncommitted" | "unmergedCommits"
>;

export const worktreeNote = (
  tasks: readonly FinishableTask[],
  ticked: ReadonlySet<string>,
) =>
  tasks.some(({ id, loss }) => loss && ticked.has(id))
    ? "Uncommitted changes are deleted with a worktree. Branches stay."
    : "Worktrees are removed. Branches stay.";

export const finishLabel = (count: number) =>
  `Finish ${count} ${count === 1 ? "task" : "tasks"}`;
