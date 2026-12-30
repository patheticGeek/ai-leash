import type { TaskSort } from "@ai-leash/core/board";
import { OPTION_PAGES } from "./messageSheets";

/** What's open over a board. One at a time, each its own step back. */
export const BOARD_SHEETS = [
  "tools",
  "access",
  "filter",
  "sort",
  "tidy",
  "epics",
  /** Its pages, about the epic that was tapped. */
  "epic",
  "epic-colour",
  "epic-delete",
  /** Of a column, or of an epic. */
  "finish-tasks",
  /** Of one of its cards, as the next ones. */
  "card",
  "move",
  "start",
  /** Pages of `start`. */
  ...OPTION_PAGES,
  "finish",
] as const;

export type BoardSheet = (typeof BOARD_SHEETS)[number];

/** Those about one card. */
export const isOfTask = (sheet: BoardSheet) =>
  BOARD_SHEETS.indexOf(sheet) >= BOARD_SHEETS.indexOf("card");

/** Where each of a task's fields is picked. */
export const TASK_FIELD_SHEETS = [
  "status",
  "priority",
  "size",
  "epic",
] as const;
export type TaskFieldSheet = (typeof TASK_FIELD_SHEETS)[number];

/** What's open over a task's own screen. */
export const TASK_SHEETS = [
  "menu",
  "access",
  ...TASK_FIELD_SHEETS,
  ...OPTION_PAGES,
  "delete",
  "finish",
] as const;
export type TaskSheet = (typeof TASK_SHEETS)[number];

/** And over that of one that isn't there yet. */
export const NEW_TASK_SHEETS = [
  "access",
  ...TASK_FIELD_SHEETS,
  ...OPTION_PAGES,
] as const;
export type NewTaskSheet = (typeof NEW_TASK_SHEETS)[number];

/** How the user has a project's board, on this phone. */
export interface BoardView {
  /** "all", "none" (tasks with no epic) or an epic id. */
  epicFilter: string;
  groupByEpic: boolean;
  sort: TaskSort;
  /** Those done more than 30 days ago are loaded. */
  includeOlderDone: boolean;
}
