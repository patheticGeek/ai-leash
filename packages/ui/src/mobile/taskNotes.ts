import type { BoardTask } from "@ai-leash/core/types";

/** What starting a task does, under the button that does it. */
export const startNote = (
  { number }: Pick<BoardTask, "number">,
  isSharedCheckout: boolean,
) =>
  isSharedCheckout
    ? "Works in the project's own folder"
    : `Creates a worktree on a new task/${number}-… branch`;
