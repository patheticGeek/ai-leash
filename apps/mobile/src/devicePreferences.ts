import type { BoardColumn } from "@ai-leash/core/board";
import {
  DEFAULT_COMPOSER_MAX_ROWS,
  type DiffSourceKind,
  isDiffSourceKind,
} from "@ai-leash/core/workspace";
import type { BoardView, ThreadsView } from "@ai-leash/ui/mobile";
import { useMemo, useSyncExternalStore } from "react";
import { newId } from "./newId";
import type { CheckoutOf } from "./useScreen";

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

/** A shell opened from this phone, as the desktop keeps its terminal tabs. */
export interface OwnShell {
  /** Its terminal's. */
  id: string;
  of: CheckoutOf;
  /** It's "Terminal N" until it says more. */
  number: number;
  /** The user's own name for it. */
  name?: string;
}

interface PhonePreferences {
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
  /** Whose, by id, for each computer's id, as two can have the same agent. One
   * that has none shows the first (`navPanelAgentIds`). */
  limitAgents: Record<string, string[]>;
  /** By computer id, the oldest first. */
  shells: Record<string, OwnShell[]>;
}

const KEY = "preferences";

const DEFAULT: PhonePreferences = {
  threadsView: {},
  boardViews: {},
  diffSource: "uncommitted",
  showNewThreadHints: true,
  composerMaxRows: DEFAULT_COMPOSER_MAX_ROWS,
  showUsageInSidebar: true,
  limitAgents: {},
  shells: {},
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

export const isSameCheckout = (a: CheckoutOf, b: CheckoutOf) =>
  "threadId" in a
    ? "threadId" in b && a.threadId === b.threadId
    : "projectId" in b && a.projectId === b.projectId;

function changeShells(
  computerId: string,
  change: (shells: OwnShell[]) => OwnShell[],
) {
  const { shells } = readDevicePreferences();
  changeDevicePreferences({
    shells: { ...shells, [computerId]: change(shells[computerId] ?? []) },
  });
}

/** One more in a checkout, which starts once it's shown. Its id. */
export function addShell(computerId: string, of: CheckoutOf): string {
  const id = newId();
  changeShells(computerId, (shells) => {
    const there = shells.filter((s) => isSameCheckout(s.of, of));
    return [...shells, { id, of, number: there.length + 1 }];
  });
  return id;
}

export function nameShell(computerId: string, id: string, name: string | null) {
  changeShells(computerId, (shells) =>
    shells.map((s) => (s.id === id ? { ...s, name: name ?? undefined } : s)),
  );
}

export function removeShell(computerId: string, id: string) {
  changeShells(computerId, (shells) => shells.filter((s) => s.id !== id));
}

/** Of a computer that's removed. */
export function forgetShells(computerId: string) {
  const { [computerId]: _, ...shells } = readDevicePreferences().shells;
  changeDevicePreferences({ shells });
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
