import { CHECKOUT_SHEETS } from "./checkoutPick";
import { MESSAGE_SHEETS } from "./messageSheets";

/** What's open over the new-thread screen. One at a time, each its own step
 * back. */
export const NEW_THREAD_SHEETS = [
  "project",
  "access",
  ...CHECKOUT_SHEETS,
  ...MESSAGE_SHEETS,
] as const;
export type NewThreadSheet = (typeof NEW_THREAD_SHEETS)[number];
