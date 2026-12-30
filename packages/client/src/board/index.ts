// @ai-leash/client/board: what's done to a board before the host has said so.
// What's kept of a board is with the other topics (`../topics`).

export type { FinishList, TaskToFinish, UnfinishedWork } from "./finishTasks";
export {
  agreedTo,
  answerWorktree,
  askListToCleanUp,
  askToCleanUp,
  finishList,
  finishTasks,
  goOnWith,
  leftBehind,
  markDoneLabel,
  pickedToFinish,
  tasksOfThread,
  tasksToFinish,
  unfinishedWork,
} from "./finishTasks";
export type { HeldBoard } from "./moveTask";
export { moveTask } from "./moveTask";
