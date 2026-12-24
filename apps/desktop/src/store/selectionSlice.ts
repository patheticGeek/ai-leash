import type { StateCreator } from "zustand";
import { getThreads } from "../data/threads";
import { LS_KEYS } from "../lib/localStorageKeys";
import { api } from "../lib/tauriApi";
import type { AppStore } from "./index";
import { localStorageJson } from "./localStorageJson";
import { isOpenSideThread } from "./panelSlice";
import type { PermissionMode } from "./permissionSlice";
import type { ThreadSummary } from "./threadSlice";

// Which backend a thread talks to, and its own model/effort choice
// there. `backendId` is a registry id (`data/backends.ts`); `model` is an
// Ollama model name, a free-text OpenAI-compatible model id, or an ACP
// agent's own model value ("" = the backend's default); `effort` and
// `agentMode` (the agent's own permission mode, e.g. "acceptEdits") are only
// used by an ACP agent that offers them.
export interface ThreadBackendSelection {
  backendId: string;
  model: string;
  effort: string | null;
  agentMode: string | null;
}

// The pre-DB `LS_KEYS.backendByThread` blob held one of these per
// thread — only read once, to migrate a row that has no `backend` yet.
function fromLegacyEntry(value: unknown): ThreadBackendSelection | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const str = (x: unknown) => (typeof x === "string" ? x : "");
  if (v.kind === "acp" && str(v.acpActiveId)) {
    return {
      backendId: str(v.acpActiveId),
      model: str(v.acpModel),
      effort: str(v.acpEffort) || null,
      agentMode: null,
    };
  }
  if (v.kind === "builtin" && str(v.providerActiveId)) {
    return {
      backendId: str(v.providerActiveId),
      model: str(v.model),
      effort: null,
      agentMode: null,
    };
  }
  return null;
}

export interface SelectionSlice {
  // Per-thread backend choice, keyed by thread id. Mirrors the
  // thread row's `backend`/`model`/`effort`/`agent_mode` columns. A
  // still-unsent new thread has no id and keeps its choice in
  // `draft.selection` instead.
  backendByThread: Record<string, ThreadBackendSelection>;
  setThreadBackend: (
    threadId: string,
    selection: ThreadBackendSelection,
  ) => void;
  // The last pick made for a thread on a phone, for its open window to take
  // over (`useThread`), which keeps its own.
  pickedElsewhere: Record<string, ThreadBackendSelection>;
  // Rust has saved it by now: only what's kept here follows.
  takePickFromElsewhere: (
    threadId: string,
    selection: ThreadBackendSelection,
    permissionMode: PermissionMode,
  ) => void;
  // Drops a deleted thread's entry — Rust already dropped the row.
  forgetThreadBackend: (threadId: string) => void;
  // Seeds `backendByThread` from freshly loaded rows — called once from
  // `threadSlice.loadAllThreads`. A row without a `backend` yet
  // falls back to the old localStorage blob once, and the blob is removed.
  hydrateThreadBackendFromRows: (rows: ThreadSummary[]) => void;
}

export const selectionSlice: StateCreator<AppStore, [], [], SelectionSlice> = (
  set,
  get,
) => ({
  backendByThread: {},
  pickedElsewhere: {},

  takePickFromElsewhere: (threadId, selection, permissionMode) =>
    set((s) => ({
      backendByThread: { ...s.backendByThread, [threadId]: selection },
      pickedElsewhere: { ...s.pickedElsewhere, [threadId]: selection },
      permissionMode: { ...s.permissionMode, [threadId]: permissionMode },
    })),

  setThreadBackend: (threadId, selection) => {
    set((s) => ({
      backendByThread: { ...s.backendByThread, [threadId]: selection },
    }));
    // Only persist a listed thread — `promoteDraft` puts the entry in
    // place just before listing it, and `markThreadStarted` flushes it
    // right after.
    // A side thread's row is hidden (never listed) but already exists.
    // `null` for a thread with no project, which is persisted all the same.
    const listed = getThreads().find((c) => c.id === threadId);
    const isSide = !listed && isOpenSideThread(get(), threadId);
    if ((!listed && !isSide) || !selection.backendId) return;
    const projectRoot = listed ? listed.projectRoot : get().projectRoot;
    void api.setThreadBackend(
      threadId,
      projectRoot,
      selection.backendId,
      selection.model || null,
      selection.effort,
      selection.agentMode,
    );
  },

  forgetThreadBackend: (threadId) =>
    set((s) => {
      if (!(threadId in s.backendByThread)) return s;
      const backendByThread = { ...s.backendByThread };
      delete backendByThread[threadId];
      return { backendByThread };
    }),

  hydrateThreadBackendFromRows: (rows) => {
    const legacy = localStorageJson.read<Record<string, unknown>>(
      LS_KEYS.backendByThread,
      {},
    );
    const hasLegacy =
      legacy && typeof legacy === "object" && Object.keys(legacy).length > 0;
    for (const row of rows) {
      if (get().backendByThread[row.id]) continue;
      if (row.backend) {
        const selection = {
          backendId: row.backend,
          model: row.model ?? "",
          effort: row.effort,
          agentMode: row.agentMode,
        };
        set((s) => ({
          backendByThread: {
            ...s.backendByThread,
            [row.id]: selection,
          },
        }));
        continue;
      }
      if (!hasLegacy) continue;
      const migrated = fromLegacyEntry(legacy[row.id]);
      if (migrated) get().setThreadBackend(row.id, migrated);
    }
    if (hasLegacy) localStorage.removeItem(LS_KEYS.backendByThread);
  },
});
