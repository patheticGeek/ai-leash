import { placeTask } from "@ai-leash/core/board";
import type {
  Board,
  BoardSummary,
  BoardTask,
  TaskPatch,
  Thread,
  ThreadPick,
} from "@ai-leash/core/types";
import type { TaskMove } from "@ai-leash/ui/board";
import {
  keepPreviousData,
  queryOptions,
  skipToken,
  useQuery,
} from "@tanstack/react-query";
import { useEffect } from "react";
import { host } from "../lib/host";
import { queryClient } from "../lib/queryClient";
import { qk } from "./keys";

/** Follows a project's board until it's told to stop. */
export function followBoard(
  projectId: string,
  includeOlderDone: boolean,
): () => void {
  const set = (board: Board) => {
    queryClient.setQueryData(qk.board(projectId, includeOlderDone), board);
    // What a board leaves out of its tasks may have changed as well.
    void queryClient.invalidateQueries({ queryKey: qk.tasks });
  };
  return host.subscribe(
    "board",
    { projectId, includeOlderDone },
    {
      onState: set,
      onEvents: (events) => {
        for (const event of events) {
          if (event.type === "changed") set(event.board);
        }
      },
      onError: console.error,
    },
  );
}

/** Follows a project's board for as long as it's on screen; undefined until
 * the host has told of it. `includeOlderDone` has the tasks that were done
 * more than 30 days ago, too: those there are stay while they load. */
export function useBoard(
  projectId: string | undefined,
  includeOlderDone: boolean,
  isEnabled = true,
): Board | undefined {
  const followed = isEnabled ? projectId : undefined;
  useEffect(() => {
    if (followed === undefined) return;
    return followBoard(followed, includeOlderDone);
  }, [followed, includeOlderDone]);
  const { data } = useQuery<Board>({
    queryKey: qk.board(projectId ?? "", includeOlderDone),
    queryFn: skipToken,
    gcTime: Number.POSITIVE_INFINITY,
    // Not another project's.
    placeholderData: (board, before) =>
      before?.queryKey[1] === projectId ? keepPreviousData(board) : undefined,
  });
  return data;
}

const SUMMARIES = queryOptions<BoardSummary[]>({
  queryKey: qk.boardSummaries,
  queryFn: skipToken,
  gcTime: Number.POSITIVE_INFINITY,
});

const NO_SUMMARIES: BoardSummary[] = [];

/** How many tasks each project that has any has, by column. */
export function useBoardSummaries(): BoardSummary[] {
  return useQuery(SUMMARIES).data ?? NO_SUMMARIES;
}

/** Follows those until it's told to stop. */
export function followBoardSummaries(): () => void {
  const set = (boards: BoardSummary[]) =>
    queryClient.setQueryData(qk.boardSummaries, boards);
  return host.subscribe(
    "boards",
    {},
    {
      onState: ({ boards }) => set(boards),
      onEvents: (events) => {
        for (const event of events) {
          if (event.type === "changed") set(event.boards);
        }
      },
      onError: console.error,
    },
  );
}

const taskQuery = (taskId: string) =>
  queryOptions<BoardTask>({
    queryKey: qk.task(taskId),
    queryFn: async () => (await host.request("board.task", { taskId })).task,
    // It's told only while its board is followed.
    staleTime: 0,
  });

/** A task with its description and pick, which its board leaves out. */
export const loadTask = (taskId: string): Promise<BoardTask> =>
  queryClient.fetchQuery(taskQuery(taskId));

/** The same, kept up to date while its board is followed. */
export function useTask(taskId: string | undefined): BoardTask | undefined {
  return useQuery({
    ...taskQuery(taskId ?? ""),
    enabled: taskId !== undefined,
  }).data;
}

export async function updateTask(
  taskId: string,
  patch: TaskPatch,
): Promise<void> {
  await host.request("board.update_task", { taskId, ...patch });
}

/** Moves a card, which is in its new place at once. Not into Done, which is to
 * finish the task (`useFinishTask`). */
export async function moveTask(
  projectId: string,
  taskId: string,
  { status, beforeId, epicId }: TaskMove,
): Promise<void> {
  const told = queryClient.getQueriesData<Board>({
    queryKey: qk.boardOf(projectId),
  });
  const placed = told.map(([key, board]) => {
    if (!board) return undefined;
    const tasks = placeTask(board.tasks, taskId, status, beforeId).map((t) =>
      t.id === taskId && epicId !== undefined
        ? { ...t, epicId: epicId ?? undefined }
        : t,
    );
    return queryClient.setQueryData<Board>(key, { ...board, tasks });
  });
  try {
    await updateTask(taskId, { status, beforeTaskId: beforeId, epicId });
  } catch (e) {
    told.forEach(([key, board], i) => {
      // Unless the host has told of the board since.
      if (board && queryClient.getQueryData(key) === placed[i]) {
        queryClient.setQueryData(key, board);
      }
    });
    throw e;
  }
}

/** Starts a task on its own pick, or what's picked here before that. */
export async function startTask(
  taskId: string,
  pick?: ThreadPick,
): Promise<Thread> {
  const { thread } = await host.request("board.start_task", { taskId, pick });
  return thread;
}
