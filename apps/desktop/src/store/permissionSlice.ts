import { isPlanTabRequest } from "@ai-leash/core/transcript";
import type {
  AnswerPermissionParams,
  Permission,
  PermissionLevel,
  PermissionRequestPayload,
} from "@ai-leash/core/types";
import type { StateCreator } from "zustand";
import { host } from "../lib/host";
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

// Every request `threadId` waits on, in the order `PermissionPrompt` steps
// through them: its own, then its sub-agents' (`ownerThreadId`), whose threads
// have no composer to ask in. Oldest first.
export function permissionsForThread(
  pending: Record<string, PermissionRequestPayload>,
  threadId: string,
): PermissionRequestPayload[] {
  const all = Object.values(pending);
  return [
    ...all.filter((p) => p.threadId === threadId),
    ...all.filter((p) => p.ownerThreadId === threadId),
  ];
}

// The first of those, if any. Used by both `ThreadComposer` (to render the
// prompt) and `navRows.tsx` (to mark the row) so the two never disagree about
// which thread is being asked.
export function permissionForThread(
  pending: Record<string, PermissionRequestPayload>,
  threadId: string,
): PermissionRequestPayload | null {
  return permissionsForThread(pending, threadId)[0] ?? null;
}

// The plan approval waiting on `threadId` that its Plan tab answers, if
// any (`isPlanTabRequest`): such a request isn't shown in the composer.
export function planRequestFor(
  s: Pick<AppStore, "pendingPermissions"> & TabState,
  threadId: string | null,
): PermissionRequestPayload | null {
  if (!threadId) return null;
  const isSide = isOpenSideThread(s, threadId);
  const own = Object.values(s.pendingPermissions).filter(
    (p) => p.threadId === threadId,
  );
  return own.find((p) => isPlanTabRequest(p, isSide)) ?? null;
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
  // Keyed by request id; insertion order is arrival order. What the host tells
  // of them (`prompts.ts`), of any thread.
  pendingPermissions: Record<string, PermissionRequestPayload>;
  // Also opens the thread's Plan tab for a plan approval (`planRequestFor`).
  addPendingPermission: (payload: PermissionRequestPayload) => void;
  resolvePendingPermission: (id: string) => void;
  // Answers a pending request: drops it at once, without waiting for the host
  // to say it's answered. `feedback` goes with a rejected plan, `isAlways` with
  // a request that can be approved for good. Rejects if the host no longer has
  // it.
  answerPermission: (
    id: string,
    approved: boolean,
    more?: Pick<AnswerPermissionParams, "feedback" | "isAlways">,
  ) => Promise<void>;
  // Saves a thread's level, which the host enforces from then on.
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
        [payload.id]: payload,
      },
    }));
    // A plan to approve opens its thread's Plan tab, which answers it.
    if (planRequestFor(get(), payload.threadId)?.id === payload.id) {
      get().openPlanTab(payload.threadId);
    }
  },

  resolvePendingPermission: (id) =>
    set((s) => {
      if (!(id in s.pendingPermissions)) return s;
      const pendingPermissions = { ...s.pendingPermissions };
      delete pendingPermissions[id];
      return { pendingPermissions };
    }),

  answerPermission: async (promptId, isApproved, more) => {
    get().resolvePendingPermission(promptId);
    const answer = { promptId, isApproved, ...more };
    await host.request("prompts.answer_permission", answer);
  },

  setPermissionMode: (threadId, mode) =>
    get().changePick(threadId, { permission: permissionOf(mode) }),
});
