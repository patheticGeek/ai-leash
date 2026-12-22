import type { ElicitationRequestPayload } from "@ai-leash/core/types";
import type { StateCreator } from "zustand";
import type { AppStore } from "./index";

// The oldest form still open for `threadId`, if any. An agent may have
// several outstanding at once, so unlike permissions (one slot per thread)
// these are keyed by request id and answered one at a time, oldest first.
// Used by both `ThreadComposer` (to render the form) and `navRows.tsx` (to
// mark the row) so the two never disagree about which project is being asked.
export function elicitationForThread(
  pending: Record<string, ElicitationRequestPayload>,
  threadId: string,
): ElicitationRequestPayload | null {
  return Object.values(pending).find((p) => p.threadId === threadId) ?? null;
}

// Every form still open for `threadId`, oldest first — what
// `ElicitationPrompt` steps through when there's more than one.
export function elicitationsForThread(
  pending: Record<string, ElicitationRequestPayload>,
  threadId: string,
): ElicitationRequestPayload[] {
  return Object.values(pending).filter((p) => p.threadId === threadId);
}

export interface ElicitationSlice {
  // Keyed by request id; insertion order is arrival order. One global
  // `elicitation://request`/`elicitation://resolved` listener pair maintains
  // this (see `NavPanel.tsx`), same shape as `pendingPermissions`.
  pendingElicitations: Record<string, ElicitationRequestPayload>;
  addPendingElicitation: (payload: ElicitationRequestPayload) => void;
  resolvePendingElicitation: (id: string) => void;
}

export const elicitationSlice: StateCreator<
  AppStore,
  [],
  [],
  ElicitationSlice
> = (set) => ({
  pendingElicitations: {},

  addPendingElicitation: (payload) =>
    set((s) => ({
      pendingElicitations: { ...s.pendingElicitations, [payload.id]: payload },
    })),

  resolvePendingElicitation: (id) =>
    set((s) => {
      if (!(id in s.pendingElicitations)) return s;
      const pendingElicitations = { ...s.pendingElicitations };
      delete pendingElicitations[id];
      return { pendingElicitations };
    }),
});
