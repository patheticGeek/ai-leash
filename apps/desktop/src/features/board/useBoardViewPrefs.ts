import { isTaskSort } from "@ai-leash/core/board";
import type { BoardViewPrefs } from "@ai-leash/ui/board";
import { useSyncExternalStore } from "react";
import { usePreference } from "../../data/preferences";
import { LS_KEYS } from "../../lib/localStorageKeys";
import { localStorageJson } from "../../store/localStorageJson";

// `includeOlderDone` is kept per project for this session only: it costs a
// bigger fetch, so a restart starts lean.
type Persisted = Omit<BoardViewPrefs, "includeOlderDone">;

// Without a `sort` a board is in the order the settings have.
type Remembered = Omit<BoardViewPrefs, "sort"> & Partial<BoardViewPrefs>;

const DEFAULTS: Remembered = {
  epicFilter: "all",
  groupByEpic: false,
  showBacklog: false,
  showDone: false,
  includeOlderDone: false,
};

function readAll(): Record<string, Partial<Persisted>> {
  const stored = localStorageJson.read<unknown>(LS_KEYS.boardViewPrefs, {});
  return stored && typeof stored === "object" && !Array.isArray(stored)
    ? (stored as Record<string, Partial<Persisted>>)
    : {};
}

// Persisted prefs by project root, plus this session's `includeOlderDone`.
const persisted = readAll();
const olderDone = new Map<string, boolean>();
const snapshots = new Map<string, Remembered>();
const listeners = new Set<() => void>();

function snapshot(root: string): Remembered {
  let snap = snapshots.get(root);
  if (!snap) {
    const p = persisted[root] ?? {};
    snap = {
      epicFilter:
        typeof p.epicFilter === "string" ? p.epicFilter : DEFAULTS.epicFilter,
      groupByEpic:
        typeof p.groupByEpic === "boolean"
          ? p.groupByEpic
          : DEFAULTS.groupByEpic,
      sort: isTaskSort(p.sort) ? p.sort : undefined,
      showBacklog:
        typeof p.showBacklog === "boolean"
          ? p.showBacklog
          : DEFAULTS.showBacklog,
      showDone:
        typeof p.showDone === "boolean" ? p.showDone : DEFAULTS.showDone,
      includeOlderDone: olderDone.get(root) ?? DEFAULTS.includeOlderDone,
    };
    snapshots.set(root, snap);
  }
  return snap;
}

function update(root: string, patch: Partial<Remembered>): void {
  const { includeOlderDone, ...rest } = { ...snapshot(root), ...patch };
  olderDone.set(root, includeOlderDone);
  persisted[root] = rest;
  localStorageJson.write(LS_KEYS.boardViewPrefs, persisted);
  snapshots.delete(root);
  for (const listener of listeners) listener();
}

// The board's epic filter, Group by epic, sort and which of Backlog and
// Done are open, remembered per project across board switches and restarts (localStorage, like the
// board's layout and collapsed lanes).
export function useBoardViewPrefs(
  projectRoot: string,
): [BoardViewPrefs, (patch: Partial<BoardViewPrefs>) => void] {
  const defaultSort = usePreference("boardSort");
  const { sort = defaultSort, ...prefs } = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => snapshot(projectRoot),
  );
  return [
    { ...prefs, sort },
    (patch) =>
      update(projectRoot, {
        ...patch,
        // Back on the default, it follows that again.
        ...(patch.sort === defaultSort ? { sort: undefined } : {}),
      }),
  ];
}
