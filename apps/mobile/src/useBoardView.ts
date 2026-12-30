import type { BoardColumn } from "@ai-leash/core/board";
import type { BoardView } from "@ai-leash/ui/mobile";
import { useState } from "react";
import {
  changeDevicePreferences,
  readDevicePreferences,
  type StoredBoardView,
} from "./devicePreferences";

const DEFAULT: Omit<StoredBoardView, "sort"> = {
  status: "in_progress",
  epicFilter: "all",
  groupByEpic: false,
  includeOlderDone: false,
};

function store(projectId: string, changes: Partial<StoredBoardView>) {
  const { boardViews } = readDevicePreferences();
  const next = { ...boardViews[projectId], ...changes };
  changeDevicePreferences({ boardViews: { ...boardViews, [projectId]: next } });
}

/** The next time the board is looked at. */
export const showColumn = (projectId: string, status: BoardColumn) =>
  store(projectId, { status });

/** How a project's board is looked at: this phone's own choice, apart from the
 * desktop's. */
export function useBoardView(projectId: string) {
  // As it was when the screen opened: a new task may be put in another column
  // under it (`showColumn`).
  const [stored, setStored] = useState<StoredBoardView>(() => {
    const { boardSort, boardViews } = readDevicePreferences();
    return { ...DEFAULT, sort: boardSort, ...boardViews[projectId] };
  });
  const change = (changes: Partial<StoredBoardView>) => {
    // Back on the settings' order, it follows that again.
    const isDefault = changes.sort === readDevicePreferences().boardSort;
    store(projectId, isDefault ? { ...changes, sort: undefined } : changes);
    setStored((was) => ({ ...was, ...changes }));
  };
  const { status, ...view } = stored;
  return {
    status,
    onStatusChange: (next: BoardColumn) => change({ status: next }),
    view,
    onViewChange: (changes: Partial<BoardView>) => change(changes),
  };
}
