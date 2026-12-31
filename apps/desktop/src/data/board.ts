import { moveTask as moveCard } from "@ai-leash/client/board";
import { BOARD, BOARDS } from "@ai-leash/client/topics";
import type { TaskMove } from "@ai-leash/core/board";
import type {
  Board,
  BoardSummary,
  BoardTask,
  FoundTask,
  TaskPatch,
  Thread,
  ThreadPick,
} from "@ai-leash/core/types";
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
  const key = qk.board(projectId, includeOlderDone);
  const set = (board: Board) => {
    queryClient.setQueryData(key, board);
    // What a board leaves out of its tasks may have changed as well.
    void queryClient.invalidateQueries({ queryKey: qk.tasks });
  };
  return host.subscribe(
    "board",
    { projectId, includeOlderDone },
    {
      onState: (state) => set(BOARD.begin(state)),
      onEvents: (events) => {
        const before = queryClient.getQueryData<Board>(key);
        if (!before) return;
        const board = BOARD.next(before, events);
        if (board !== before) set(board);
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
  const key = qk.boardSummaries;
  return host.subscribe(
    "boards",
    {},
    {
      onState: (state) => queryClient.setQueryData(key, BOARDS.begin(state)),
      onEvents: (events) =>
        queryClient.setQueryData<BoardSummary[]>(
          key,
          (boards) => boards && BOARDS.next(boards, events),
        ),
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

/** The task of any project an `@task:` mention's handle names, and whose it is;
 * neither once it was deleted. */
export const foundTaskQuery = (handle: string) =>
  queryOptions<FoundTask>({
    queryKey: qk.foundTask(handle),
    queryFn: () => host.request("board.find_task", { handle }),
    staleTime: 0,
  });

export async function updateTask(
  taskId: string,
  patch: TaskPatch,
): Promise<void> {
  await host.request("board.update_task", { taskId, ...patch });
}

/** Moves a card, which is in its new place at once. Not into Done, which is to
 * finish the task (`useFinishTask`). */
export function moveTask(
  projectId: string,
  taskId: string,
  move: TaskMove,
): Promise<void> {
  const held = queryClient
    .getQueriesData<Board>({ queryKey: qk.boardOf(projectId) })
    .map(([key]) => ({
      read: () => queryClient.getQueryData<Board>(key),
      write: (board: Board) => queryClient.setQueryData<Board>(key, board),
    }));
  return moveCard(host, held, taskId, move);
}

/** Starts a task on its own pick, or what's picked here before that. */
export async function startTask(
  taskId: string,
  pick?: ThreadPick,
): Promise<Thread> {
  const { thread } = await host.request("board.start_task", { taskId, pick });
  return thread;
}
