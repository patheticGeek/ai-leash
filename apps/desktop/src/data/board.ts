import {
  columnTasks,
  PRIORITY_LABELS,
  placeTask,
  STATUS_LABELS,
  TASK_PRIORITIES,
  TASK_SIZES,
  TASK_STATUSES,
} from "@ai-leash/core/board";
import type {
  Board,
  BoardSummary,
  Task,
  TaskPriority,
  TaskSize,
  TaskStatus,
} from "@ai-leash/core/types";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { queryClient } from "../lib/queryClient";
import { api } from "../lib/tauriApi";
import { useTauriEvent } from "../lib/useTauriEvent";
import { qk } from "./keys";

export type { Board, BoardSummary, Task, TaskPriority, TaskSize, TaskStatus };

// The board's own logic is @ai-leash/core's; re-exported beside its queries.
export {
  columnTasks,
  PRIORITY_LABELS,
  STATUS_LABELS,
  TASK_PRIORITIES,
  TASK_SIZES,
  TASK_STATUSES,
};

// The effort level a task of this size starts with on the native
// agent — same mapping as Rust's `board::lifecycle::effort_for_size`.
export function effortForSize(size: TaskSize | null): string | null {
  if (size === "xs" || size === "s") return "low";
  if (size === "m") return "medium";
  if (size === "l" || size === "xl") return "high";
  return null;
}

// One project's board. `includeOlderDone` pulls in Done tasks older than the
// last 30 days too. Kept live by `useBoardListener`; the previous variant
// stays on screen while the other one loads, so toggling "load older"
// doesn't flash an empty board.
export function useBoard(
  projectRoot: string,
  includeOlderDone: boolean,
  enabled = true,
): Board | undefined {
  const { data } = useQuery({
    queryKey: qk.board(projectRoot, includeOlderDone),
    queryFn: () => api.getBoard(projectRoot, includeOlderDone),
    placeholderData: keepPreviousData,
    enabled,
  });
  return data;
}

const NO_SUMMARIES: BoardSummary[] = [];

// Per-column counts for every project with a board.
export function useBoardSummaries(): BoardSummary[] {
  const { data } = useQuery({
    queryKey: qk.boardSummaries,
    queryFn: api.listBoardSummaries,
  });
  return data ?? NO_SUMMARIES;
}

// One always-mounted `board://changed` listener (see
// `useThreadsListener` for why one global listener). The payload only
// names the project, so this refetches rather than patches.
export function useBoardListener() {
  useTauriEvent<{ projectRoot: string; taskId: string | null; reason: string }>(
    "board://changed",
    (payload) => {
      void queryClient.invalidateQueries({
        queryKey: qk.boardOf(payload.projectRoot),
      });
      void queryClient.invalidateQueries({ queryKey: qk.boardSummaries });
    },
  );
}

// Drag and drop: shows the card in its new place at once, then asks Rust to
// make it so; `board://changed` (or a failure) brings the real order back.
export async function moveTask(
  projectRoot: string,
  taskId: string,
  status: TaskStatus,
  beforeId: string | null,
): Promise<void> {
  const prefix = qk.boardOf(projectRoot);
  await queryClient.cancelQueries({ queryKey: prefix });
  queryClient.setQueriesData<Board>({ queryKey: prefix }, (board) => {
    if (!board) return board;
    return {
      ...board,
      tasks: placeTask(board.tasks, taskId, status, beforeId),
    };
  });
  try {
    await api.moveTask(taskId, status, beforeId);
  } finally {
    void queryClient.invalidateQueries({ queryKey: prefix });
  }
}
