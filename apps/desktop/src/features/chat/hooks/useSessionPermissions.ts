import { useEffect } from "react";
import { getConversations } from "../../../data/conversations";
import { getPreferences } from "../../../data/preferences";
import { api } from "../../../lib/tauriApi";
import {
  permissionsForSession,
  planRequestFor,
  useAppStore,
} from "../../../store";
import { isOpenSideChat } from "../../../store/panelSlice";
import type { PermissionMode } from "../../../store/permissionSlice";

// This conversation's permission level plus whichever permission request
// (its own or a spawned sub-agent's) is currently waiting on an answer.
// `agentModes`: the agent advertises modes of its own, which the permission
// picker shows instead — AI Leash's own level is then not in effect.
export function useSessionPermissions(
  sessionId: string | null,
  agentModes: boolean,
  setError: (message: string | null) => void,
) {
  // Permission level — see `setPermissionMode`'s doc comment in
  // the store. Enforcement is backend-side and in-memory only, so this
  // pushes whatever's already stored down to it once per mount (the panel
  // remounts per conversation — see `TabContentHost`'s portal key) to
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
  // While the agent's own modes are in charge, a saved Full access must not
  // keep auto-approving behind a picker that no longer shows it — the
  // backend level goes to Ask first without touching the saved choice,
  // which comes back if the conversation switches to a backend without
  // modes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: mount-only re-sync (see comment above) — must not re-fire when permissionMode itself changes
  useEffect(() => {
    if (!sessionId) return;
    if (agentModes) {
      void api.setPermissionMode(sessionId, "", "ask-first", false);
    } else {
      setPermissionMode(sessionId, permissionMode);
    }
  }, [sessionId, agentModes]);

  // Resolves to a real request only while this project (or a sub-agent it
  // spawned) has one pending — see `permissionForSession` — other than a
  // plan approval its Plan tab answers (`planRequestFor`). Global listeners
  // that populate `pendingPermissions` live in `LeftBar.tsx`, always mounted
  // regardless of which project is currently open, same pattern as
  // `useGeneratingListener`.
  const pendingPermissions = useAppStore((s) => s.pendingPermissions);
  const planRequestId = useAppStore(
    (s) => planRequestFor(s, sessionId)?.id ?? null,
  );
  const answerPermission = useAppStore((s) => s.answerPermission);
  const pendingPermission = sessionId
    ? (permissionsForSession(pendingPermissions, sessionId).find(
        (p) => p.id !== planRequestId,
      ) ?? null)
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
    try {
      await answerPermission(id, approved);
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
