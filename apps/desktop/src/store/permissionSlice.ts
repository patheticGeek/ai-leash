import { isPlanTabRequest } from "@ai-leash/core/transcript";
import type {
  PermissionLevel,
  PermissionRequestPayload,
} from "@ai-leash/core/types";
import type { StateCreator } from "zustand";
import { getThreads } from "../data/threads";
import { LS_KEYS } from "../lib/localStorageKeys";
import { api } from "../lib/tauriApi";
import type { AppStore } from "./index";
import { localStorageJson } from "./localStorageJson";
import { isOpenSideThread, type TabState } from "./panelSlice";
import type { ThreadSummary } from "./threadSlice";

// AI Leash's own permission levels, least access first (see
// `PERMISSION_LEVEL_OPTIONS`).
export type PermissionMode = PermissionLevel;

export function isPermissionMode(value: unknown): value is PermissionMode {
  return (
    value === "ask-first" || value === "auto-review" || value === "full-access"
  );
}

// Ask/Bypass, from before the three levels, as a level (the old localStorage
// blob; Rust migrated the database's own values).
function legacyPermissionMode(value: unknown): PermissionMode | null {
  if (isPermissionMode(value)) return value;
  if (value === "ask") return "ask-first";
  if (value === "bypass") return "full-access";
  return null;
}

// Per-thread permission level for tool-call permission prompts (edits,
// shell commands, ACP's own permission requests) — see the picker next to
// the model picker in `ComposerToolbar.tsx`. Persisted in `threads.
// permission_mode` (`db::set_thread_permission_mode`) so it survives
// an app restart, but the actual enforcement lives backend-side
// (`request_permission` in permissions.rs, reading `AppState.
// permission_levels`) — that's in-memory only, so `ThreadView` re-sends
// whatever's stored here once per mount to keep the backend in sync (see
// `setPermissionMode`'s doc comment below).

// Resolves "does this project have a permission request waiting" — an
// exact match (a top-level thread's own tool call), or a sub-agent
// spawned from it (the backend stamps `ownerThreadId` on the request — see
// `PermissionRequest` in permissions.rs), since a sub-agent has no textarea
// of its own to show a popover above. Used by both `ThreadView.tsx` (to render
// the popover) and `navRows.tsx` (to mark the row) so the two never disagree
// about which project a given request belongs to.
export function permissionForThread(
  pending: Record<string, PermissionRequestPayload>,
  threadId: string,
): PermissionRequestPayload | null {
  if (pending[threadId]) return pending[threadId];
  return (
    Object.values(pending).find((p) => p.ownerThreadId === threadId) ?? null
  );
}

// Every request waiting on this project, in the order `PermissionPrompt`
// steps through them: its own first (the one `permissionForThread` returns),
// then its sub-agents' in arrival order.
export function permissionsForThread(
  pending: Record<string, PermissionRequestPayload>,
  threadId: string,
): PermissionRequestPayload[] {
  const own = pending[threadId];
  const subAgents = Object.values(pending).filter(
    (p) => p !== own && p.ownerThreadId === threadId,
  );
  return own ? [own, ...subAgents] : subAgents;
}

// The plan approval waiting on `threadId` that its Plan tab answers, if
// any (`isPlanTabRequest`): such a request isn't shown in the composer.
export function planRequestFor(
  s: Pick<AppStore, "pendingPermissions"> & TabState,
  threadId: string | null,
): PermissionRequestPayload | null {
  if (!threadId) return null;
  const request = s.pendingPermissions[threadId];
  return request && isPlanTabRequest(request, isOpenSideThread(s, threadId))
    ? request
    : null;
}

// `permissionsForThread`, less the one the Plan tab answers: what the
// composer's permission prompt steps through.
export function promptPermissionsForThread(
  s: Pick<AppStore, "pendingPermissions"> & TabState,
  threadId: string,
): PermissionRequestPayload[] {
  const plan = planRequestFor(s, threadId);
  return permissionsForThread(s.pendingPermissions, threadId).filter(
    (p) => p !== plan,
  );
}

export interface PermissionSlice {
  // Per-thread permission level — see the module doc comment above.
  // Missing entry means the thread kind's default from Settings.
  permissionMode: Record<string, PermissionMode>;
  // Keyed by the *exact* thread id the request came from — for a sub-agent
  // that's its own id, not its parent's. `permissionForThread` (above) is
  // what resolves "does this project have anything pending", checking both an
  // exact match and any request whose `ownerThreadId` is it, since a
  // sub-agent's tool calls have nowhere of their own to surface a popover —
  // they're shown above the *parent* project's textarea instead. One global `permission://request`/
  // `permission://resolved` listener pair maintains this (see
  // `NavPanel.tsx`), same shape as `thread://generating` — one listener total,
  // not one per project, since the backend event itself carries `threadId`.
  pendingPermissions: Record<string, PermissionRequestPayload>;
  // Also opens the thread's Plan tab for a plan approval (`planRequestFor`).
  addPendingPermission: (payload: PermissionRequestPayload) => void;
  resolvePendingPermission: (id: string) => void;
  // Answers a pending request: drops it at once (optimistic, no flicker
  // waiting on `permission://resolved`), then tells the backend. `feedback`
  // goes with a rejected plan. Rejects if the backend no longer has it.
  answerPermission: (
    id: string,
    approved: boolean,
    feedback?: string,
  ) => Promise<void>;
  // Persists the choice (in memory here, and to `threads.
  // permission_mode` via `set_permission_mode`, which also flips the
  // backend's in-memory level) — see the module doc comment.
  // `ThreadView.tsx` also calls this once on mount with whatever's already
  // stored, to re-sync the backend's in-memory state after an app restart.
  setPermissionMode: (threadId: string, mode: PermissionMode) => void;
  // Drops a deleted thread's saved permission level — called by
  // `threadSlice.deleteThread`, mirroring
  // `selectionSlice.forgetThreadBackend`. Rust already drops the row's own
  // `permission_mode` column as part of deleting the thread, so this
  // only needs to clear the in-memory map.
  forgetPermissionMode: (threadId: string) => void;
  // Seeds `permissionMode` from freshly loaded rows, migrating the old
  // localStorage blob for a row that doesn't have a DB value yet — mirrors
  // `selectionSlice.hydrateThreadBackendFromRows`.
  hydratePermissionModeFromRows: (rows: ThreadSummary[]) => void;
}

export const permissionSlice: StateCreator<
  AppStore,
  [],
  [],
  PermissionSlice
> = (set, get) => ({
  // Seeded by `hydratePermissionModeFromRows` once threads load.
  permissionMode: {},
  pendingPermissions: {},

  addPendingPermission: (payload) => {
    set((s) => ({
      pendingPermissions: {
        ...s.pendingPermissions,
        [payload.threadId]: payload,
      },
    }));
    // A plan to approve opens its thread's Plan tab, which answers it.
    if (planRequestFor(get(), payload.threadId)?.id === payload.id) {
      get().openPlanTab(payload.threadId);
    }
  },

  resolvePendingPermission: (id) =>
    set((s) => {
      const entry = Object.entries(s.pendingPermissions).find(
        ([, p]) => p.id === id,
      );
      if (!entry) return s;
      const pendingPermissions = { ...s.pendingPermissions };
      delete pendingPermissions[entry[0]];
      return { pendingPermissions };
    }),

  answerPermission: async (id, approved, feedback) => {
    get().resolvePendingPermission(id);
    await api.respondPermission(id, approved, feedback);
  },

  setPermissionMode: (threadId, mode) => {
    set((s) => ({
      permissionMode: { ...s.permissionMode, [threadId]: mode },
    }));
    // The in-memory level must always change (enforcement can't wait);
    // persisting needs a listed thread. `threads` (not a DB
    // round trip) is the right check here: `markThreadStarted` lists
    // a new thread *before* its first message lands in SQLite, and flushes
    // this map's entry right after — a DB-existence check at that moment
    // would still say "not yet". A still-unsent new thread never gets here
    // (no id): its pick lives in `draft.permissionMode`.
    // A side thread's row is hidden (never listed) but already exists.
    const listed = getThreads().find((c) => c.id === threadId);
    const persist = !!listed || isOpenSideThread(get(), threadId);
    const projectRoot = listed ? listed.projectRoot : get().projectRoot;
    void api.setPermissionMode(threadId, projectRoot, mode, persist);
  },

  forgetPermissionMode: (threadId) =>
    set((s) => {
      if (!(threadId in s.permissionMode)) return s;
      const permissionMode = { ...s.permissionMode };
      delete permissionMode[threadId];
      return { permissionMode };
    }),

  hydratePermissionModeFromRows: (rows) => {
    const legacy = localStorageJson.read<Record<string, unknown>>(
      LS_KEYS.permissionMode,
      {},
    );
    const hasLegacy =
      legacy && typeof legacy === "object" && Object.keys(legacy).length > 0;
    for (const row of rows) {
      if (get().permissionMode[row.id]) continue;
      if (isPermissionMode(row.permissionMode)) {
        const mode = row.permissionMode;
        set((s) => ({
          permissionMode: { ...s.permissionMode, [row.id]: mode },
        }));
        continue;
      }
      if (!hasLegacy) continue;
      const migrated = legacyPermissionMode(legacy[row.id]);
      if (migrated) get().setPermissionMode(row.id, migrated);
    }
    if (hasLegacy) localStorage.removeItem(LS_KEYS.permissionMode);
  },
});
