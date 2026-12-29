import { isActiveEpic } from "@ai-leash/core/board";
import type { BoardEpic, BoardTask } from "@ai-leash/core/types";

// Which epic's tasks a board shows, and in which groups: the desktop's and the
// phone's alike.

// Epic filter values besides an epic's own id.
export const ALL_EPICS = "all";
export const NO_EPIC = "none";

// The filter as it applies: one that was picked for an epic that's finished,
// parked or gone since is All epics.
export function epicFilterOf(
  board: { epics: readonly BoardEpic[] } | null | undefined,
  picked: string,
): string {
  if (!board || picked === ALL_EPICS || picked === NO_EPIC) return picked;
  const epic = board.epics.find((e) => e.id === picked);
  return epic && isActiveEpic(epic) ? picked : ALL_EPICS;
}

export const filterByEpic = (tasks: readonly BoardTask[], epicFilter: string) =>
  tasks.filter(
    (t) => epicFilter === ALL_EPICS || (t.epicId ?? NO_EPIC) === epicFilter,
  );

// The epic a new task gets under the filter.
export const filteredEpicId = (epicFilter: string) =>
  epicFilter === ALL_EPICS || epicFilter === NO_EPIC ? null : epicFilter;

// A group of tasks, one epic's or those without (`epicId` null).
export interface EpicLane {
  key: string;
  epicId: string | null;
  epic?: BoardEpic;
  label: string;
}

// The groups of `filtered`, the last one those with no epic. An epic that's
// finished or parked is only there for the tasks it still has, after the
// active ones.
export function epicLanes(
  epics: readonly BoardEpic[],
  filtered: readonly BoardTask[],
  epicFilter: string,
): EpicLane[] {
  const isShown = (key: string) =>
    epicFilter === ALL_EPICS || epicFilter === key;
  const others = epics.filter(
    (e) => !isActiveEpic(e) && filtered.some((t) => t.epicId === e.id),
  );
  return [
    ...[...epics.filter(isActiveEpic), ...others]
      .filter((e) => isShown(e.id))
      .map((e) => ({ key: e.id, epicId: e.id, epic: e, label: e.title })),
    ...(isShown(NO_EPIC)
      ? [{ key: NO_EPIC, epicId: null, label: "No epic" }]
      : []),
  ];
}
