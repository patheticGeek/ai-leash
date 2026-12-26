import type { BoardColumn } from "@ai-leash/core/board";
import type { BoardView } from "@ai-leash/ui/mobile";
import { useState } from "react";

// How each project's board is looked at: this phone's own choice, apart from
// the desktop's.
interface Stored extends BoardView {
  /** The column looked at last. */
  status: BoardColumn;
}

const KEY = "boards-view";

const DEFAULT: Stored = {
  status: "in_progress",
  epicFilter: "all",
  groupByEpic: false,
  includeOlderDone: false,
};

/** By project id, which no two computers share. */
function loadAll(): Record<string, Partial<Stored>> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}");
  } catch {
    return {};
  }
}

function store(projectId: string, changes: Partial<Stored>) {
  const all = loadAll();
  const next = { ...all, [projectId]: { ...all[projectId], ...changes } };
  localStorage.setItem(KEY, JSON.stringify(next));
}

/** The next time the board is looked at. */
export const showColumn = (projectId: string, status: BoardColumn) =>
  store(projectId, { status });

export function useBoardView(projectId: string) {
  const [stored, setStored] = useState<Stored>(() => ({
    ...DEFAULT,
    ...loadAll()[projectId],
  }));
  const change = (changes: Partial<Stored>) => {
    store(projectId, changes);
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
