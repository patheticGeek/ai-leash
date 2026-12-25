import type { StateCreator } from "zustand";
import { qk } from "../data/keys";
import { getSubAgents, setSubAgents } from "../data/subAgents";
import { queryClient } from "../lib/queryClient";
import { api } from "../lib/tauriApi";
import type { AppStore } from "./index";
import { sideThreadIdsOf, withoutTabs } from "./panelSlice";

// The sub-agent *list* (status, timings, model) is a query now — see
// `data/subAgents.ts`'s `useSubAgents(ownerId)`, and each one's transcript is a
// thread's like any other (`data/threadStreams.ts`). What stays here is the
// cleanup that goes with removing one.
export interface SubAgentSlice {
  // Drops every sub-agent spawned by `ownerThreadId` from the frontend —
  // called alongside `/clear` (`ThreadView.tsx`) and a thread delete,
  // since the backend deletes their rows too. Empties the cached list right
  // away (the `thread://changed` refetch confirms it) and closes their tabs (a
  // stale tab pointing at a deleted transcript would 404 on its next load).
  // The parent may be a side thread,
  // whose sub-agents' tabs are the open thread's; clearing the open thread
  // leaves those alone, as its side threads stay.
  clearSubAgentJobsForOwner: (ownerThreadId: string) => void;
  // Removes a single finished sub-agent (Sub-agents tab's delete button —
  // see `SubAgentsTab.tsx`), on the backend (`db::delete_sub_agent`) and in
  // the cached list, tabs and threads.
  deleteSubAgentJob: (
    ownerThreadId: string,
    subThreadId: string,
  ) => Promise<void>;
}

export const subAgentSlice: StateCreator<AppStore, [], [], SubAgentSlice> = (
  set,
  get,
) => {
  return {
    clearSubAgentJobsForOwner: (ownerThreadId) => {
      const ownsOpenTabs = get().activeThreadId === ownerThreadId;
      const removedIds = new Set(
        getSubAgents(ownerThreadId).map((t) => t.subThreadId),
      );
      if (ownsOpenTabs) {
        const sides = new Set(
          sideThreadIdsOf(get()).flatMap((side) =>
            getSubAgents(side).map((t) => t.subThreadId),
          ),
        );
        for (const t of [...get().threadTabs, ...get().panelTabs]) {
          if (
            t.kind === "subagent" &&
            t.subThreadId &&
            !sides.has(t.subThreadId)
          ) {
            removedIds.add(t.subThreadId);
          }
        }
      }
      setSubAgents(ownerThreadId, () => []);
      if (removedIds.size === 0) return;
      set((s) => {
        return {
          ...withoutTabs(
            s,
            (t) =>
              t.kind === "subagent" &&
              !!t.subThreadId &&
              removedIds.has(t.subThreadId),
          ),
        };
      });
      get().persistActiveThreadTabState();
    },

    deleteSubAgentJob: async (ownerThreadId, subThreadId) => {
      await api.deleteSubAgent(subThreadId);
      setSubAgents(ownerThreadId, (prev) =>
        prev.filter((t) => t.subThreadId !== subThreadId),
      );
      void queryClient.invalidateQueries({
        queryKey: qk.subAgents(ownerThreadId),
      });
      void queryClient.invalidateQueries({
        queryKey: qk.subAgent(subThreadId),
      });
      set((s) => {
        return {
          ...withoutTabs(
            s,
            (t) => t.kind === "subagent" && t.subThreadId === subThreadId,
          ),
        };
      });
      get().persistActiveThreadTabState();
    },
  };
};
