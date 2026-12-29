// A project's board as data: its columns, the names of statuses and
// priorities, a column's tasks in order, and where a moved task lands.

import type {
  BoardTask,
  FinishConfirmation,
  LinkedThread,
  TaskPriority,
  TaskSize,
  TaskStatus,
} from "../types/index.ts";

// The statuses that have a column.
export type BoardColumn = Exclude<TaskStatus, "unknown">;

// Where a card was moved to.
export interface TaskMove {
  status: BoardColumn;
  // The card it lands before; null for the column's end.
  beforeId: string | null;
  // Its new epic (null: none), only when it's in another from then on.
  epicId?: string | null;
  // Into Done without having been done.
  isDropped?: boolean;
}

// Column order on the board, left to right.
export const TASK_STATUSES: BoardColumn[] = [
  "backlog",
  "todo",
  "in_progress",
  "review",
  "done",
];

export const STATUS_LABELS: Record<TaskStatus, string> = {
  backlog: "Backlog",
  todo: "Todo",
  in_progress: "In progress",
  review: "Review",
  done: "Done",
  unknown: "Unknown",
};

export const TASK_PRIORITIES: TaskPriority[] = [
  "urgent",
  "high",
  "medium",
  "low",
];

export const PRIORITY_LABELS: Record<TaskPriority, string> = {
  urgent: "Urgent",
  high: "High",
  medium: "Medium",
  low: "Low",
  unknown: "Unknown",
};

export const TASK_SIZES: TaskSize[] = ["xs", "s", "m", "l", "xl"];

// The effort level a task of this size starts with on the native
// agent — same mapping as Rust's `board::lifecycle::effort_for_size`.
export function effortForSize(size: TaskSize | undefined): string | undefined {
  if (size === "xs" || size === "s") return "low";
  if (size === "m") return "medium";
  if (size === "l" || size === "xl") return "high";
  return undefined;
}

// The tasks in one column, in the order they're shown.
export function columnTasks(
  tasks: readonly BoardTask[],
  status: TaskStatus,
): BoardTask[] {
  return tasks.filter((t) => t.status === status);
}

// The tasks with one moved to `status`, before the card `beforeId` (null:
// the column's end): the board's new state before the host answers, or
// all there is to a move where there's no host (stories, the demo).
export function placeTask(
  tasks: readonly BoardTask[],
  taskId: string,
  status: TaskStatus,
  beforeId: string | null,
): BoardTask[] {
  const others = tasks.filter((t) => t.id !== taskId);
  const moved = tasks
    .filter((t) => t.id === taskId)
    .map((t) => ({ ...t, status }));
  const at = others.findIndex((t) => t.id === beforeId);
  return others.toSpliced(at === -1 ? others.length : at, 0, ...moved);
}

/** The threads that work on a task, those that aren't done first. An older
 * computer only tells of one. */
export const threadsOf = ({
  threads,
  threadId,
}: Pick<BoardTask, "threads" | "threadId">): LinkedThread[] =>
  threads ?? (threadId ? [{ id: threadId }] : []);

/** The threads that have something to clean up, of those that are done with
 * these tasks and the one that's marked as done with them. */
export const threadsToCleanUp = (
  tasks: readonly { loss?: Pick<FinishConfirmation, "threadsToCleanUp"> }[],
  threadLoss?: Pick<FinishConfirmation, "threadsToCleanUp">,
): string[] => {
  const losses = [threadLoss, ...tasks.map(({ loss }) => loss)];
  return [...new Set(losses.flatMap((loss) => loss?.threadsToCleanUp ?? []))];
};
