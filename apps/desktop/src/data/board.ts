import { placeTask } from "@ai-leash/core/board";
import type { Board, BoardSummary, TaskStatus } from "@ai-leash/core/types";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { host } from "../lib/hostApi";
import { queryClient } from "../lib/queryClient";
import { useTauriEvent } from "../lib/useTauriEvent";
import { qk } from "./keys";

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
    queryFn: () => host.board.get(projectRoot, { includeOlderDone }),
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
    queryFn: host.board.listSummaries,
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
    await host.board.moveTask(taskId, status, beforeId);
  } finally {
    void queryClient.invalidateQueries({ queryKey: prefix });
  }
}
