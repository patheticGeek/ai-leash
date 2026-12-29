import { WORKTREE_SHEETS } from "./checkoutPick";
import { MESSAGE_SHEETS } from "./messageSheets";
import { THREAD_ACTION_SHEETS } from "./threadActionSheets";

/** The messages that wait, and one of them by its id. */
export type QueuedSheet = "queue" | `queued-${number}`;

export const queuedIdIn = (sheet: string | null): number | null =>
  sheet && /^queued-\d+$/.test(sheet) ? Number(sheet.slice(7)) : null;

const SHEETS = [
  "tools",
  "reply",
  // A message's images, in the viewer.
  "image",
  "limit",
  "review",
  "access",
  "queue",
  "todos",
  "running",
  "plan",
  // What the desktop has banners for.
  "session",
  "history",
  "vision",
  ...WORKTREE_SHEETS,
  ...THREAD_ACTION_SHEETS,
  ...MESSAGE_SHEETS,
] as const;

/** What's open over a thread. One at a time, each its own step back. */
export type ThreadSheet = (typeof SHEETS)[number] | QueuedSheet;

/** The one with that name, if there's any. */
export const threadSheetNamed = (name: string | null): ThreadSheet | null =>
  SHEETS.find((sheet) => sheet === name) ??
  (queuedIdIn(name) === null ? null : (name as QueuedSheet));
