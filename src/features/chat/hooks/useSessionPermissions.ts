import { useEffect } from "react";
import { getConversations } from "../../../data/conversations";
import { getPreferences } from "../../../data/preferences";
import { api } from "../../../lib/tauriApi";
import { permissionForSession, useAppStore } from "../../../store";
import { isOpenSideChat } from "../../../store/panelSlice";
import type { PermissionMode } from "../../../store/permissionSlice";

// This conversation's Ask/Bypass permission mode plus whichever permission
// request (its own or a spawned sub-agent's) is currently waiting on an
// answer. Ask/Bypass applies to every backend, next to an external agent's own
// modes: Bypass answers each permission request itself, whatever the mode.
export function useSessionPermissions(
  sessionId: string | null,
  setError: (message: string | null) => void,
) {
  // Ask/Bypass permission mode — see `setPermissionMode`'s doc comment in
  // the store. Enforcement is backend-side and in-memory only, so this
  // pushes whatever's already stored down to it once per mount (the panel
  // remounts per conversation — see `App.tsx`'s `key={viewEpoch}`) to
  // restore it after an app restart. A still-unsent new thread (`sessionId`
  // null) keeps its pick in `draft.permissionMode` and tells the backend
  // nothing until its first message (`promoteDraft` carries it over).
  const permissionMode = useAppStore(
    (s) =>
      (sessionId ? s.permissionMode[sessionId] : s.draft?.permissionMode) ??
      (() => {
        const role = sessionId
          ? getConversations().find(
              (conversation) => conversation.id === sessionId,
            )?.role
          : null;
        const preferences = getPreferences();
        return role === "project"
          ? preferences.projectChatDefaultPermission
          : role === "side" || (sessionId && isOpenSideChat(s, sessionId))
            ? preferences.sideChatDefaultPermission
            : preferences.taskChatDefaultPermission;
      })(),
  );
  const setPermissionMode = useAppStore((s) => s.setPermissionMode);
  const setDraftPermissionMode = useAppStore((s) => s.setDraftPermissionMode);
  // biome-ignore lint/correctness/useExhaustiveDependencies: mount-only re-sync (see comment above) — must not re-fire when permissionMode itself changes
  useEffect(() => {
    if (sessionId) setPermissionMode(sessionId, permissionMode);
  }, [sessionId]);

  // Resolves to a real request only while this project (or a sub-agent it
  // spawned) has one pending — see `permissionForSession`. Global listeners
  // that populate `pendingPermissions` live in `LeftBar.tsx`, always mounted
  // regardless of which project is currently open, same pattern as
  // `useGeneratingListener`.
  const pendingPermissions = useAppStore((s) => s.pendingPermissions);
  const resolvePendingPermission = useAppStore(
    (s) => s.resolvePendingPermission,
  );
  const pendingPermission = sessionId
    ? permissionForSession(pendingPermissions, sessionId)
    : null;

  // Clears the popover immediately (optimistic — no round-trip flicker)
  // rather than waiting for the backend's own `permission://resolved`, which
  // still fires regardless and is what makes this safe even when a
  // sub-agent's request got answered from its *parent's* popover instance.
  // `requestId`: which of several pending requests (the one the prompt has
  // stepped to); the oldest when left out.
  async function respondPermission(approved: boolean, requestId?: string) {
    const id = requestId ?? pendingPermission?.id;
    if (!id) return;
    resolvePendingPermission(id);
    try {
      await api.respondPermission(id, approved);
    } catch (e) {
      setError(String(e));
    }
  }

  return {
    permissionMode,
    setPermissionMode: (mode: PermissionMode) =>
      sessionId
        ? setPermissionMode(sessionId, mode)
        : setDraftPermissionMode(mode),
    pendingPermission,
    respondPermission,
  };
}
