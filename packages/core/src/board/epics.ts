import type { Board, BoardEpic, BoardTask } from "../types/index.ts";

// Active: it's on the board. Parked: the user took it off for now, and its
// unfinished tasks with it. Finished: it has had tasks, and none is open; one
// that's added brings it back.
export type EpicState = "active" | "parked" | "finished";

export function epicState({
  isArchived,
  openCount = 0,
  doneCount = 0,
  droppedCount = 0,
}: BoardEpic): EpicState {
  if (isArchived) return "parked";
  return openCount === 0 && doneCount + droppedCount > 0
    ? "finished"
    : "active";
}

export const isActiveEpic = (epic: BoardEpic) => epicState(epic) === "active";

// The epics a task can be put in: the active ones, and the one it's in.
export const pickableEpics = <T extends BoardEpic>(
  epics: readonly T[],
  current?: string | null,
): T[] => epics.filter((epic) => isActiveEpic(epic) || epic.id === current);

// The tasks a board shows: not the unfinished ones of a parked epic.
export function shownTasks(
  board: Pick<Board, "tasks" | "epics"> | null | undefined,
): BoardTask[] {
  if (!board) return [];
  const parked = new Set(
    board.epics.filter((e) => e.isArchived).map((e) => e.id),
  );
  return board.tasks.filter(
    (t) => t.status === "done" || !t.epicId || !parked.has(t.epicId),
  );
}

export interface EpicProgress {
  inProgress: number;
  review: number;
  // In Todo or Backlog.
  waiting: number;
  done: number;
  dropped: number;
  // All but the dropped ones.
  total: number;
}

// How far an epic is. Its own counts know of tasks a board leaves out.
export function epicProgress(
  epic: BoardEpic,
  tasks: readonly BoardTask[],
): EpicProgress {
  const open = tasks.filter((t) => t.epicId === epic.id && t.status !== "done");
  const count = (status: BoardTask["status"]) =>
    open.filter((t) => t.status === status).length;
  const inProgress = count("in_progress");
  const review = count("review");
  const all = Math.max(open.length, epic.openCount ?? 0);
  const { doneCount: done = 0, droppedCount: dropped = 0 } = epic;
  return {
    inProgress,
    review,
    waiting: all - inProgress - review,
    done,
    dropped,
    total: all + done,
  };
}

// "1 in progress · 3 in review · 2 to do · 11 done".
export function progressText(progress: EpicProgress): string {
  const { inProgress, review, waiting, done, dropped } = progress;
  const parts: [number, string][] = [
    [inProgress, "in progress"],
    [review, "in review"],
    [waiting, "to do"],
    [done, "done"],
    [dropped, "dropped"],
  ];
  return (
    parts
      .filter(([n]) => n > 0)
      .map(([n, what]) => `${n} ${what}`)
      .join(" · ") || "No tasks yet"
  );
}
