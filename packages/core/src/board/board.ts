// A project's board as data: its columns, the names of statuses and
// priorities, a column's tasks in order, and where a moved task lands.

import type {
  AgentDefaults,
  Task,
  TaskAgentSettings,
  TaskPriority,
  TaskSize,
  TaskStatus,
} from "../types/board.ts";

// Column order on the board, left to right.
export const TASK_STATUSES: TaskStatus[] = [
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
};

export const TASK_SIZES: TaskSize[] = ["xs", "s", "m", "l", "xl"];

// The effort level a task of this size starts with on the native
// agent — same mapping as Rust's `board::lifecycle::effort_for_size`.
export function effortForSize(size: TaskSize | null): string | null {
  if (size === "xs" || size === "s") return "low";
  if (size === "m") return "medium";
  if (size === "l" || size === "xl") return "high";
  return null;
}

// What a task's saved settings start its thread with; unset parts are null.
export function resolveAgent(task: TaskAgentSettings): AgentDefaults {
  return {
    backendId: task.modelBackendId ?? null,
    model: task.model ?? null,
    effort: task.effort ?? null,
    agentMode: task.agentMode ?? null,
    permissionMode: task.permissionMode ?? null,
  };
}

// The tasks in one column, in display order.
export function columnTasks(tasks: Task[], status: TaskStatus): Task[] {
  return tasks
    .filter((t) => t.status === status)
    .sort((a, b) => a.position - b.position);
}

// Where `placeTask` puts a card: the same midpoint Rust picks
// (`db::move_task`), which renumbers a column whose gap gets too small.
function positionBefore(
  tasks: Task[],
  taskId: string,
  status: TaskStatus,
  beforeId: string | null,
): number {
  const column = columnTasks(tasks, status).filter((t) => t.id !== taskId);
  const index =
    beforeId === null
      ? column.length
      : Math.max(
          0,
          column.findIndex((t) => t.id === beforeId),
        );
  const prev = column[index - 1]?.position;
  const next = column[index]?.position;
  if (prev !== undefined && next !== undefined) return (prev + next) / 2;
  if (prev !== undefined) return prev + 1024;
  if (next !== undefined) return next - 1024;
  return 1024;
}

// The tasks with one moved to `status`, before the card `beforeId` (null:
// the column's end): the board's new state before the backend answers, or
// all there is to a move where there's no backend (stories, the demo).
export function placeTask(
  tasks: Task[],
  taskId: string,
  status: TaskStatus,
  beforeId: string | null,
): Task[] {
  const position = positionBefore(tasks, taskId, status, beforeId);
  return tasks.map((t) => (t.id === taskId ? { ...t, status, position } : t));
}
