import { createFrameBatcher } from "@ai-leash/client/threads";
import type { Entry } from "@ai-leash/core/transcript";
import type { StateCreator } from "zustand";
import { qk } from "../data/keys";
import { getSubAgents, setSubAgents } from "../data/subAgents";
import { host } from "../lib/hostApi";
import { queryClient } from "../lib/queryClient";
import type { AppStore } from "./index";
import { sideThreadIdsOf, withoutTabs } from "./panelSlice";

// The sub-agent *list* (status, timings, model) is a query now — see
// `data/subAgents.ts`'s `useSubAgents(ownerId)`. What stays here is only
// the live, per-frame part: each sub-agent's streamed transcript while it
// runs, plus the cleanup that goes with removing one.
export interface SubAgentSlice {
  subAgentThreads: Record<string, Entry[]>;
  // Drops every sub-agent spawned by `ownerThreadId` from the frontend —
  // called alongside `/clear` (`ThreadView.tsx`) and a thread delete,
  // since the backend deletes their rows too. Empties the cached list right
  // away (the `thread://changed` refetch confirms it), closes their tabs (a
  // stale tab pointing at a deleted transcript would 404 on its next load)
  // and drops their live `subAgentThreads`. The parent may be a side thread,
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
  setSubAgentEntries: (
    subThreadId: string,
    updater: (prev: Entry[]) => Entry[],
  ) => void;
}

type SubAgentEntriesUpdate = [subThreadId: string, (prev: Entry[]) => Entry[]];

export const subAgentSlice: StateCreator<AppStore, [], [], SubAgentSlice> = (
  set,
  get,
) => {
  // A sub-agent streams as fast as its parent does — its updates are
  // applied together once per frame, in one `set`, rather than one store
  // update (and re-render of every subscriber) per chunk.
  const pending = createFrameBatcher<SubAgentEntriesUpdate>((updates) =>
    set((s) => {
      const subAgentThreads = { ...s.subAgentThreads };
      for (const [id, updater] of updates) {
        subAgentThreads[id] = updater(subAgentThreads[id] ?? []);
      }
      return { subAgentThreads };
    }),
  );
  // A removed sub-agent's queued updates mustn't bring its thread back.
  const forgetPending = (removed: (id: string) => boolean) =>
    pending.discard(([id]) => !removed(id));

  return {
    subAgentThreads: {},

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
      forgetPending((id) => removedIds.has(id));
      set((s) => {
        const subAgentThreads = Object.fromEntries(
          Object.entries(s.subAgentThreads).filter(
            ([id]) => !removedIds.has(id),
          ),
        );
        return {
          subAgentThreads,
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
      await host.threadActions.deleteSubAgent(subThreadId);
      setSubAgents(ownerThreadId, (prev) =>
        prev.filter((t) => t.subThreadId !== subThreadId),
      );
      void queryClient.invalidateQueries({
        queryKey: qk.subAgents(ownerThreadId),
      });
      void queryClient.invalidateQueries({
        queryKey: qk.subAgent(subThreadId),
      });
      forgetPending((id) => id === subThreadId);
      set((s) => {
        const subAgentThreads = { ...s.subAgentThreads };
        delete subAgentThreads[subThreadId];
        return {
          subAgentThreads,
          ...withoutTabs(
            s,
            (t) => t.kind === "subagent" && t.subThreadId === subThreadId,
          ),
        };
      });
      get().persistActiveThreadTabState();
    },

    setSubAgentEntries: (subThreadId, updater) =>
      pending.push([subThreadId, updater]),
  };
};
