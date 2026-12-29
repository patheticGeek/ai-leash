/** The menu of what can be done to a thread, and what its rows lead to. Each
 * takes the menu's place. */
export const THREAD_ACTION_SHEETS = [
  "menu",
  "rename",
  "clear",
  "finish",
  "linked-tasks",
  "finish-tasks",
  "cleanup",
  "delete",
] as const;

export type ThreadActionSheet = (typeof THREAD_ACTION_SHEETS)[number];
