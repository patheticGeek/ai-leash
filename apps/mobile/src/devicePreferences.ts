import {
  type BoardColumn,
  DEFAULT_TASK_SORT,
  type TaskSort,
} from "@ai-leash/core/board";
import {
  DEFAULT_COMPOSER_MAX_ROWS,
  type DiffSourceKind,
  isDiffSourceKind,
} from "@ai-leash/core/workspace";
import type { BoardView, ProjectOpens, ThreadsView } from "@ai-leash/ui/mobile";
import { useMemo, useSyncExternalStore } from "react";

// How things look on this phone, whichever computer it shows. The desktop has
// its own (`DevicePreferences`); how a computer's agents work is that
// computer's.

export interface StoredThreadsView extends ThreadsView {
  /** By id, which no two computers share. */
  collapsedProjects: string[];
  isDoneOpen: boolean;
}

export interface StoredBoardView extends BoardView {
  /** The column looked at last. */
  status: BoardColumn;
}

interface PhonePreferences {
  threadsView: Partial<StoredThreadsView>;
  /** By project id, which no two computers share. */
  boardViews: Record<string, Partial<StoredBoardView>>;
  /** The order a board is in until another is picked there. */
  boardSort: TaskSort;
  /** What a tap on a project on Home opens. */
  projectOpens: ProjectOpens;
  /** What a checkout is compared with. */
  diffSource: DiffSourceKind;
  showNewThreadHints: boolean;
  /** Lines the message box grows to. */
  composerMaxRows: number;
  /** The agents' limits on Home, as at the foot of the desktop's nav panel. */
  showUsageInSidebar: boolean;
  /** Whose, by id, for each computer's id, as two can have the same agent. One
   * that has none shows the first (`navPanelAgentIds`). */
  limitAgents: Record<string, string[]>;
}

const KEY = "preferences";

const DEFAULT: PhonePreferences = {
  threadsView: {},
  boardViews: {},
  boardSort: DEFAULT_TASK_SORT,
  projectOpens: "board",
  diffSource: "uncommitted",
  showNewThreadHints: true,
  composerMaxRows: DEFAULT_COMPOSER_MAX_ROWS,
  showUsageInSidebar: true,
  limitAgents: {},
};

/** What's missing in it is as in `otherwise`. */
function parse<T extends object>(stored: string | null, otherwise: T): T {
  try {
    return { ...otherwise, ...JSON.parse(stored ?? "{}") };
  } catch {
    return otherwise;
  }
}

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const readDevicePreferences = () =>
  parse(localStorage.getItem(KEY), DEFAULT);

export function changeDevicePreferences(changes: Partial<PhonePreferences>) {
  const next = { ...readDevicePreferences(), ...changes };
  localStorage.setItem(KEY, JSON.stringify(next));
  for (const listener of listeners) listener();
}

export function useDevicePreferences(): PhonePreferences {
  const stored = useSyncExternalStore(subscribe, () =>
    localStorage.getItem(KEY),
  );
  return useMemo(() => parse(stored, DEFAULT), [stored]);
}

/** Of a computer that's removed. */
export function forgetLimitAgents(computerId: string) {
  const { [computerId]: _, ...limitAgents } =
    readDevicePreferences().limitAgents;
  changeDevicePreferences({ limitAgents });
}

/** Up to 0.2 each had a key of its own. */
export function importOldPreferences() {
  const source = localStorage.getItem("diff-source");
  const threads = localStorage.getItem("threads-view");
  const boards = localStorage.getItem("boards-view");
  if (source === null && threads === null && boards === null) return;
  if (localStorage.getItem(KEY) === null) {
    changeDevicePreferences({
      threadsView: parse(threads, {}),
      boardViews: parse(boards, {}),
      ...(isDiffSourceKind(source) ? { diffSource: source } : {}),
    });
  }
  for (const key of ["diff-source", "threads-view", "boards-view"]) {
    localStorage.removeItem(key);
  }
}
