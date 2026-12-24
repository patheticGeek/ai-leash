import { placeTask } from "@ai-leash/core/board";
import type { HostApi, ProjectBoard } from "@ai-leash/core/host";
import type { TaskStatus } from "@ai-leash/core/types";
import { useCallback, useEffect, useRef, useState } from "react";

export interface BoardState {
  /** Null until it's known. What there was stays while the host can't be
   * reached. */
  board: ProjectBoard | null;
  /** Why there's none, or none newer. */
  error: string | null;
  /** Reads it again, after an error. */
  reload: () => void;
  /** Shows the card in its new place at once, then has the host put it there.
   * Rejects with what the user is to know, and the card is back where it was. */
  moveTask: (
    taskId: string,
    status: TaskStatus,
    beforeId: string | null,
  ) => Promise<void>;
}

interface Known {
  projectRoot: string | null;
  board: ProjectBoard | null;
  error: string | null;
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A project's board, read again whenever the host says it changed.
 * `projectRoot`: null for none. */
export function useBoard(
  host: HostApi,
  projectRoot: string | null,
  {
    includeOlderDone = false,
    isOn = true,
  }: { includeOlderDone?: boolean; isOn?: boolean } = {},
): BoardState {
  const [known, setKnown] = useState<Known>({
    projectRoot,
    board: null,
    error: null,
  });
  // Only the last answer asked for counts, and none while a card is on its way:
  // it could be from before.
  const asked = useRef(0);
  const moving = useRef(0);
  // As last shown, for a move that fails.
  const shown = useRef<ProjectBoard | null>(null);

  const read = useCallback(() => {
    if (!isOn || projectRoot === null) return;
    const turn = ++asked.current;
    host.board.get(projectRoot, { includeOlderDone }).then(
      (board) => {
        if (asked.current !== turn || moving.current > 0) return;
        shown.current = board;
        setKnown({ projectRoot, board, error: null });
      },
      (e) => {
        if (asked.current !== turn) return;
        setKnown((was) => ({
          projectRoot,
          board: was.projectRoot === projectRoot ? was.board : null,
          error: messageOf(e),
        }));
      },
    );
  }, [host, projectRoot, includeOlderDone, isOn]);

  useEffect(() => {
    if (!isOn || projectRoot === null) return;
    const subscription = host.board.subscribe(projectRoot, read, read);
    // One that won't say what changes may still have the board.
    subscription.ready.then(read, read);
    return () => {
      asked.current += 1;
      subscription.close();
    };
  }, [host, projectRoot, isOn, read]);

  const moveTask = useCallback(
    async (taskId: string, status: TaskStatus, beforeId: string | null) => {
      const before = shown.current;
      const show = (board: ProjectBoard | null) => {
        shown.current = board;
        setKnown((was) => ({ ...was, board }));
      };
      moving.current += 1;
      if (before) {
        const tasks = placeTask(before.tasks, taskId, status, beforeId);
        show({ ...before, tasks });
      }
      const settle = () => {
        moving.current -= 1;
        read();
      };
      await host.board.moveTask(taskId, status, beforeId).then(settle, (e) => {
        show(before);
        settle();
        throw e;
      });
    },
    [host, read],
  );

  const isIt = known.projectRoot === projectRoot;
  return {
    board: isIt ? known.board : null,
    error: isIt ? known.error : null,
    reload: read,
    moveTask,
  };
}
