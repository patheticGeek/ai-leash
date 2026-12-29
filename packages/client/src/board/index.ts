// @ai-leash/client/board: what's done to a board before the host has said so.
// What's kept of a board is with the other topics (`../topics`).

export type { FinishList, TaskToFinish } from "./finishTasks";
export {
  finishList,
  finishTasks,
  markDoneLabel,
  pickedToFinish,
  tasksOfThread,
  tasksToFinish,
} from "./finishTasks";
export type { HeldBoard } from "./moveTask";
export { moveTask } from "./moveTask";
