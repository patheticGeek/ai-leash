import type { BoardEpic, BoardTask } from "@ai-leash/core/types";
import { useState } from "react";

// Which epic's tasks a board shows, and in which groups: the desktop's and the
// phone's alike.

// Epic filter values besides an epic's own id.
export const ALL_EPICS = "all";
export const NO_EPIC = "none";

// The filter as it applies, and what sets it for now. A remembered epic that's
// since been deleted or archived falls back to All epics (only once the board
// has loaded, so it isn't judged early). An archived epic picked in the menu
// this session still applies.
export function useEpicFilter(
  board: { epics: readonly BoardEpic[] } | null | undefined,
  remembered: string,
): [epicFilter: string, pickEpic: (epicFilter: string) => void] {
  const [picked, setPicked] = useState<string | null>(null);
  const epic = board?.epics.find((e) => e.id === remembered);
  const isValid =
    !board ||
    remembered === ALL_EPICS ||
    remembered === NO_EPIC ||
    (epic !== undefined && (!epic.isArchived || picked === epic.id));
  return [isValid ? remembered : ALL_EPICS, setPicked];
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

// The groups of `filtered`, the last one those with no epic. An archived epic
// is only there for the tasks it still has.
export function epicLanes(
  epics: readonly BoardEpic[],
  filtered: readonly BoardTask[],
  epicFilter: string,
): EpicLane[] {
  const isShown = (key: string) =>
    epicFilter === ALL_EPICS || epicFilter === key;
  return [
    ...epics
      .filter(
        (e) =>
          (!e.isArchived || filtered.some((t) => t.epicId === e.id)) &&
          isShown(e.id),
      )
      .map((e) => ({ key: e.id, epicId: e.id, epic: e, label: e.title })),
    ...(isShown(NO_EPIC)
      ? [{ key: NO_EPIC, epicId: null, label: "No epic" }]
      : []),
  ];
}
