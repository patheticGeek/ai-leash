import type { Thread } from "../types/index.ts";

/** Why a thread stays in its worktree. */
export interface FixedWorktree {
  /** For the user. The host refuses with the same words. */
  why: string;
  /** Only until its turn is over. */
  isForNow: boolean;
}

/** Why a started thread can't be moved to another worktree right now. Null: it
 * can. */
export function fixedWorktree(
  thread: Pick<Thread, "isBoard" | "mainThreadId">,
  isRunning: boolean,
): FixedWorktree | null {
  if (thread.isBoard) {
    const why =
      "The project thread always works in the project's main checkout.";
    return { why, isForNow: false };
  }
  if (thread.mainThreadId !== undefined) {
    const why =
      "A side thread works where its main thread does, and moves along with it.";
    return { why, isForNow: false };
  }
  if (!isRunning) return null;
  const why = "You can switch worktrees once the agent has finished its turn.";
  return { why, isForNow: true };
}
