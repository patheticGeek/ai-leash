import type {
  ElicitationAnswer,
  ElicitationRequestPayload,
} from "@ai-leash/core/types";
import type { StateCreator } from "zustand";
import { host } from "../lib/host";
import type { AppStore } from "./index";

// Every form `threadId` waits on, in the order `ElicitationPrompt` steps
// through them: its own, then its sub-agents', whose threads have no composer
// to ask in (as `permissionsForThread`). An agent may have several
// outstanding at once, so these are keyed by request id; oldest first.
export function elicitationsForThread(
  pending: Record<string, ElicitationRequestPayload>,
  threadId: string,
): ElicitationRequestPayload[] {
  const all = Object.values(pending);
  return [
    ...all.filter((p) => p.threadId === threadId),
    ...all.filter((p) => p.ownerThreadId === threadId),
  ];
}

// The first of those, if any. Used by both `ThreadComposer` (to render the
// form) and `navRows.tsx` (to mark the row) so the two never disagree about
// which thread is being asked.
export function elicitationForThread(
  pending: Record<string, ElicitationRequestPayload>,
  threadId: string,
): ElicitationRequestPayload | null {
  return elicitationsForThread(pending, threadId)[0] ?? null;
}

export interface ElicitationSlice {
  // Keyed by request id, as `pendingPermissions`.
  pendingElicitations: Record<string, ElicitationRequestPayload>;
  addPendingElicitation: (payload: ElicitationRequestPayload) => void;
  resolvePendingElicitation: (id: string) => void;
  // As `answerPermission`.
  answerElicitation: (id: string, answer: ElicitationAnswer) => Promise<void>;
}

export const elicitationSlice: StateCreator<
  AppStore,
  [],
  [],
  ElicitationSlice
> = (set, get) => ({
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

  answerElicitation: async (promptId, answer) => {
    get().resolvePendingElicitation(promptId);
    await host.request("prompts.answer_question", { promptId, answer });
  },
});
