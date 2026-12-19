import type { StateCreator } from "zustand";
import { getConversations } from "../data/conversations";
import { isPlanTabRequest } from "../lib/chatPlans";
import { LS_KEYS } from "../lib/localStorageKeys";
import type {
  PermissionLevel,
  PermissionRequestPayload,
} from "../lib/tauriApi";
import { api } from "../lib/tauriApi";
import type { ConversationSummary } from "./conversationSlice";
import type { AppStore } from "./index";
import { localStorageJson } from "./localStorageJson";
import { isOpenSideChat, type TabState } from "./panelSlice";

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

// Per-session permission level for tool-call permission prompts (edits,
// shell commands, ACP's own permission requests) — see the picker next to
// the model picker in `ChatToolbar.tsx`. Persisted in `conversations.
// permission_mode` (`db::set_conversation_permission_mode`) so it survives
// an app restart, but the actual enforcement lives backend-side
// (`request_permission` in permissions.rs, reading `AppState.
// permission_levels`) — that's in-memory only, so `ChatPanel` re-sends
// whatever's stored here once per mount to keep the backend in sync (see
// `setPermissionMode`'s doc comment below).

// Resolves "does this project have a permission request waiting" — an
// exact match (a top-level conversation's own tool call), or a sub-agent
// spawned from it (the backend stamps `parentSessionId` on the request — see
// `PermissionRequest` in permissions.rs), since a sub-agent has no textarea
// of its own to show a popover above. Used by both `ChatPanel.tsx` (to render
// the popover) and `LeftBar.tsx` (to glow the row) so the two never disagree
// about which project a given request belongs to.
export function permissionForSession(
  pending: Record<string, PermissionRequestPayload>,
  sessionId: string,
): PermissionRequestPayload | null {
  if (pending[sessionId]) return pending[sessionId];
  return (
    Object.values(pending).find((p) => p.parentSessionId === sessionId) ?? null
  );
}

// Every request waiting on this project, in the order `PermissionPrompt`
// steps through them: its own first (the one `permissionForSession` returns),
// then its sub-agents' in arrival order.
export function permissionsForSession(
  pending: Record<string, PermissionRequestPayload>,
  sessionId: string,
): PermissionRequestPayload[] {
  const own = pending[sessionId];
  const subAgents = Object.values(pending).filter(
    (p) => p !== own && p.parentSessionId === sessionId,
  );
  return own ? [own, ...subAgents] : subAgents;
}

// The plan approval waiting on `sessionId` that its Plan tab answers, if
// any (`isPlanTabRequest`): such a request isn't shown in the composer.
export function planRequestFor(
  s: Pick<AppStore, "pendingPermissions"> & TabState,
  sessionId: string | null,
): PermissionRequestPayload | null {
  if (!sessionId) return null;
  const request = s.pendingPermissions[sessionId];
  return request && isPlanTabRequest(request, isOpenSideChat(s, sessionId))
    ? request
    : null;
}

// `permissionsForSession`, less the one the Plan tab answers: what the
// composer's permission prompt steps through.
export function promptPermissionsForSession(
  s: Pick<AppStore, "pendingPermissions"> & TabState,
  sessionId: string,
): PermissionRequestPayload[] {
  const plan = planRequestFor(s, sessionId);
  return permissionsForSession(s.pendingPermissions, sessionId).filter(
    (p) => p !== plan,
  );
}

export interface PermissionSlice {
  // Per-conversation permission level — see the module doc comment above.
  // Missing entry means the chat kind's default from Settings.
  permissionMode: Record<string, PermissionMode>;
  // Keyed by the *exact* session id the request came from — for a sub-agent
  // that's its own id, not its parent's. `permissionForSession` (above) is
  // what resolves "does this project have anything pending", checking both an
  // exact match and any request whose `parentSessionId` is it, since a
  // sub-agent's tool calls have nowhere of their own to surface a popover —
  // they're shown above the *parent* project's textarea instead. One global `permission://request`/
  // `permission://resolved` listener pair maintains this (see
  // `LeftBar.tsx`), same shape as `chat://generating` — one listener total,
  // not one per project, since the backend event itself carries `sessionId`.
  pendingPermissions: Record<string, PermissionRequestPayload>;
  // Also opens the chat's Plan tab for a plan approval (`planRequestFor`).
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
  // Persists the choice (in memory here, and to `conversations.
  // permission_mode` via `set_permission_mode`, which also flips the
  // backend's in-memory level) — see the module doc comment.
  // `ChatPanel.tsx` also calls this once on mount with whatever's already
  // stored, to re-sync the backend's in-memory state after an app restart.
  setPermissionMode: (sessionId: string, mode: PermissionMode) => void;
  // Drops a deleted conversation's saved permission level — called by
  // `conversationSlice.deleteConversation`, mirroring
  // `selectionSlice.forgetConversationBackend`. Rust already drops the row's own
  // `permission_mode` column as part of deleting the conversation, so this
  // only needs to clear the in-memory map.
  forgetPermissionMode: (sessionId: string) => void;
  // Seeds `permissionMode` from freshly loaded rows, migrating the old
  // localStorage blob for a row that doesn't have a DB value yet — mirrors
  // `selectionSlice.hydrateConversationBackendFromRows`.
  hydratePermissionModeFromRows: (rows: ConversationSummary[]) => void;
}

export const permissionSlice: StateCreator<
  AppStore,
  [],
  [],
  PermissionSlice
> = (set, get) => ({
  // Seeded by `hydratePermissionModeFromRows` once conversations load.
  permissionMode: {},
  pendingPermissions: {},

  addPendingPermission: (payload) => {
    set((s) => ({
      pendingPermissions: {
        ...s.pendingPermissions,
        [payload.sessionId]: payload,
      },
    }));
    // A plan to approve opens its chat's Plan tab, which answers it.
    if (planRequestFor(get(), payload.sessionId)?.id === payload.id) {
      get().openPlanTab(payload.sessionId);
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

  setPermissionMode: (sessionId, mode) => {
    set((s) => ({
      permissionMode: { ...s.permissionMode, [sessionId]: mode },
    }));
    // The in-memory level must always change (enforcement can't wait);
    // persisting needs a listed conversation. `conversations` (not a DB
    // round trip) is the right check here: `markConversationStarted` lists
    // a new thread *before* its first message lands in SQLite, and flushes
    // this map's entry right after — a DB-existence check at that moment
    // would still say "not yet". A still-unsent new thread never gets here
    // (no id): its pick lives in `draft.permissionMode`.
    // A side chat's row is hidden (never listed) but already exists.
    const listed = getConversations().find((c) => c.id === sessionId);
    const persist = !!listed || isOpenSideChat(get(), sessionId);
    const projectRoot = listed ? listed.projectRoot : get().projectRoot;
    void api.setPermissionMode(sessionId, projectRoot, mode, persist);
  },

  forgetPermissionMode: (sessionId) =>
    set((s) => {
      if (!(sessionId in s.permissionMode)) return s;
      const permissionMode = { ...s.permissionMode };
      delete permissionMode[sessionId];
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
