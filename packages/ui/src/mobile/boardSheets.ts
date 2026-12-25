import type { TaskAgentSheet } from "./TaskAgent";

/** What's open over a board. One at a time, each its own step back. */
export const BOARD_SHEETS = [
  "tools",
  "epics",
  /** Of one of its cards, as the next ones. */
  "card",
  "start",
  /** Opened from `start`. */
  "models",
  "finish",
] as const;

export type BoardSheet = (typeof BOARD_SHEETS)[number];

/** What's open over a task's own screen. */
export const TASK_SHEETS = [
  "menu",
  "agent",
  "models",
  "delete",
  "finish",
] as const satisfies readonly (TaskAgentSheet | string)[];

export type TaskSheet = (typeof TASK_SHEETS)[number];

/** How the user has a project's board, on this phone. */
export interface BoardView {
  /** "all", "none" (tasks with no epic) or an epic id. */
  epicFilter: string;
  groupByEpic: boolean;
  /** Those done more than 30 days ago are loaded. */
  includeOlderDone: boolean;
}
