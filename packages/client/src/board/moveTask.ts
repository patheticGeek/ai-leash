import { placeTask, type TaskMove } from "@ai-leash/core/board";
import type { HostClient } from "@ai-leash/core/host";
import type {
  Board,
  BoardTask,
  HostMethods,
  HostTopics,
} from "@ai-leash/core/types";

/** One place an app keeps a board in, as it's shown. */
export interface HeldBoard {
  /** Undefined until the host has told of it. */
  read: () => Board | undefined;
  write: (board: Board) => void;
}

// To another column is an update, within one isn't.
function changed(
  task: BoardTask,
  board: Board,
  epicId: TaskMove["epicId"],
): BoardTask {
  const before = board.tasks.find((t) => t.id === task.id);
  return {
    ...task,
    ...(epicId === undefined ? {} : { epicId: epicId ?? undefined }),
    ...(before?.status === task.status
      ? {}
      : { updatedAt: Math.floor(Date.now() / 1000) }),
  };
}

const moved = (
  board: Board,
  taskId: string,
  { status, beforeId, epicId }: TaskMove,
): Board => ({
  ...board,
  tasks: placeTask(board.tasks, taskId, status, beforeId).map((t) =>
    t.id === taskId ? changed(t, board, epicId) : t,
  ),
});

/** Moves a card, which is in its new place at once, and back where it was if
 * the host says no. Not into Done, which is to finish the task
 * (`board.finish_task`). `held`: every place the board is kept in. */
export async function moveTask(
  host: HostClient<HostMethods, HostTopics>,
  held: readonly HeldBoard[],
  taskId: string,
  move: TaskMove,
): Promise<void> {
  const shown = held.flatMap(({ read, write }) => {
    const before = read();
    if (!before) return [];
    write(moved(before, taskId, move));
    // As kept, which needn't be the object that was written.
    return [{ read, write, before, after: read() }];
  });
  try {
    const { status, beforeId: beforeTaskId, epicId } = move;
    await host.request("board.update_task", {
      taskId,
      status,
      beforeTaskId,
      epicId,
    });
  } catch (e) {
    for (const { read, write, before, after } of shown) {
      // Unless the host has told of the board since.
      if (read() === after) write(before);
    }
    throw e;
  }
}
