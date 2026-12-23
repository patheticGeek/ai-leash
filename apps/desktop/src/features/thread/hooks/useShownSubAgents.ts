import { useShallow } from "zustand/react/shallow";
import { useSubAgentsOf } from "@/data/subAgents";
import { sideThreadIdsOf, useAppStore } from "@/store";

// The sub-agents of the thread on screen and of its side threads, which live
// in its tabs: what the Sub-agents tab lists, and the running counts and tab
// indicators beside it. Each job's `ownerThreadId` says whose it is. Scoped
// to the open thread, or another's still-running ones would count too.
export function useShownSubAgents() {
  const activeThreadId = useAppStore((s) => s.activeThreadId);
  const sideThreadIds = useAppStore(useShallow(sideThreadIdsOf));
  const ownerIds = activeThreadId ? [activeThreadId, ...sideThreadIds] : [];
  return { ...useSubAgentsOf(ownerIds), ownerIds, sideThreadIds };
}
