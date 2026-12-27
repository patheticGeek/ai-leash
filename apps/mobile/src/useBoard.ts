import { type HeldBoard, moveTask } from "@ai-leash/client/board";
import { BOARD, useTopic } from "@ai-leash/client/topics";
import type { TaskMove } from "@ai-leash/core/board";
import type { BoardParams } from "@ai-leash/core/types";
import type { ComputerHost } from "./link/computerHosts";

/** A project's board as the computer tells of it: null until it has.
 * `includeOlderDone`: with the tasks that were done more than 30 days ago,
 * too. */
export function useBoard(
  { host, topics }: ComputerHost,
  projectId: string,
  {
    includeOlderDone = false,
    isOn,
  }: { includeOlderDone?: boolean; isOn: boolean },
) {
  const all: BoardParams = { projectId, includeOlderDone: true };
  const latest: BoardParams = { projectId };
  const older = useTopic(topics, BOARD, isOn && includeOlderDone ? all : null);
  // What there is stays while the older ones load.
  const recent = useTopic(topics, BOARD, isOn && !older.value ? latest : null);

  const held = (params: BoardParams): HeldBoard => ({
    read: () => topics.read(BOARD, params).value,
    write: (board) => topics.update(BOARD, params, () => board),
  });

  return {
    board: older.value ?? recent.value ?? null,
    error: (older.error ?? recent.error)?.message ?? null,
    reload: () => {
      older.retry();
      recent.retry();
    },
    /** Shown at once, and back where it was if the computer says no. */
    moveTask: (taskId: string, move: TaskMove) =>
      moveTask(host, [held(latest), held(all)], taskId, move),
  };
}
