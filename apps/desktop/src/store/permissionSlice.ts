import { isPlanTabRequest } from "@ai-leash/core/transcript";
import type {
  Permission,
  PermissionLevel,
  PermissionRequestPayload,
} from "@ai-leash/core/types";
import type { StateCreator } from "zustand";
import { api } from "../lib/tauriApi";
import type { AppStore } from "./index";
import { isOpenSideThread, type TabState } from "./panelSlice";

// AI Leash's own permission levels, least access first (see
// `PERMISSION_LEVEL_OPTIONS`).
export type PermissionMode = PermissionLevel;

export function isPermissionMode(value: unknown): value is PermissionMode {
  return (
    value === "ask-first" || value === "auto-review" || value === "full-access"
  );
}

const PERMISSIONS: Record<PermissionLevel, Permission> = {
  "ask-first": "ask_first",
  "auto-review": "auto_review",
  "full-access": "full_access",
};

/** The host's name of a level, and the window's of the host's. */
export const permissionOf = (level: PermissionLevel): Permission =>
  PERMISSIONS[level];
export const levelOf = (
  permission: Permission | undefined,
): PermissionLevel | undefined =>
  (Object.keys(PERMISSIONS) as PermissionLevel[]).find(
    (level) => PERMISSIONS[level] === permission,
  );

// Ask/Bypass, from before the three levels, as a level (the old localStorage
// blob; Rust migrated the database's own values).
export function legacyPermissionMode(value: unknown): PermissionMode | null {
  if (isPermissionMode(value)) return value;
  if (value === "ask") return "ask-first";
  if (value === "bypass") return "full-access";
  return null;
}

// Per-thread permission level for tool-call permission prompts (edits,
// shell commands, ACP's own permission requests) — see the picker next to
// the model picker in `ComposerToolbar.tsx`. It's one of the thread's picks
// (`Thread.pick`), so it survives an app restart, but the actual enforcement
// (`request_permission` in permissions.rs) reads what's in the host's memory,
// so `useThreadPermissions` picks it anew once per mount.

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
  // Keyed by the *exact* thread id the request came from — for a sub-agent
  // that's its own id, not its parent's. `permissionForThread` (above) is
  // what resolves "does this project have anything pending", checking both an
  // exact match and any request whose `ownerThreadId` is it, since a
  // sub-agent's tool calls have nowhere of their own to surface a popover —
  // they're shown above the *parent* project's textarea instead. One global `permission://request`/
  // `permission://resolved` listener pair maintains this (see
  // `NavPanel.tsx`) — one listener total, not one per project, since the
  // backend event itself carries `threadId`.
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
  // Saves a thread's level, which the host enforces from then on. Always asks,
  // even for the level its row has (see above).
  setPermissionMode: (threadId: string, mode: PermissionMode) => void;
}

export const permissionSlice: StateCreator<
  AppStore,
  [],
  [],
  PermissionSlice
> = (set, get) => ({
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

  setPermissionMode: (threadId, mode) =>
    get().changePick(threadId, { permission: permissionOf(mode) }),
});
