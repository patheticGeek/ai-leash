import type { TaskStatus } from "@ai-leash/core/types";
import {
  DEFAULT_COMPOSER_MAX_ROWS,
  type DiffSourceKind,
  isDiffSourceKind,
} from "@ai-leash/core/workspace";
import type { BoardView, ThreadsView } from "@ai-leash/ui/mobile";
import { useMemo, useSyncExternalStore } from "react";
import { parseStored, store, subscribeStored } from "./stored";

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
  status: TaskStatus;
}

interface DevicePreferences {
  threadsView: Partial<StoredThreadsView>;
  /** By project id, which no two computers share. */
  boardViews: Record<string, Partial<StoredBoardView>>;
  /** What a checkout is compared with. */
  diffSource: DiffSourceKind;
  showNewThreadHints: boolean;
  /** Lines the message box grows to. */
  composerMaxRows: number;
  /** The agents' limits on Home, as at the foot of the desktop's nav panel. */
  showUsageInSidebar: boolean;
  /** Whose, by id; null until picked (`navPanelAgentIds`). */
  sidebarUsageAgents: string[] | null;
}

const KEY = "preferences";

const DEFAULT: DevicePreferences = {
  threadsView: {},
  boardViews: {},
  diffSource: "uncommitted",
  showNewThreadHints: true,
  composerMaxRows: DEFAULT_COMPOSER_MAX_ROWS,
  showUsageInSidebar: true,
  sidebarUsageAgents: null,
};

export const readDevicePreferences = () =>
  parseStored(localStorage.getItem(KEY), DEFAULT);

export const changeDevicePreferences = (changes: Partial<DevicePreferences>) =>
  store(KEY, { ...readDevicePreferences(), ...changes });

export function useDevicePreferences(): DevicePreferences {
  const stored = useSyncExternalStore(subscribeStored, () =>
    localStorage.getItem(KEY),
  );
  return useMemo(() => parseStored(stored, DEFAULT), [stored]);
}

/** Up to 0.2 each had a key of its own. */
export function importOldPreferences() {
  const source = localStorage.getItem("diff-source");
  const threads = localStorage.getItem("threads-view");
  const boards = localStorage.getItem("boards-view");
  if (source === null && threads === null && boards === null) return;
  if (localStorage.getItem(KEY) === null) {
    changeDevicePreferences({
      threadsView: parseStored(threads, {}),
      boardViews: parseStored(boards, {}),
      ...(isDiffSourceKind(source) ? { diffSource: source } : {}),
    });
  }
  for (const key of ["diff-source", "threads-view", "boards-view"]) {
    localStorage.removeItem(key);
  }
}
