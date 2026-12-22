import type { AppStore } from "../../store";
import type { WorkspaceTab } from "../../store/panelSlice";

// The thread a tab shows, if it shows one. A board's primary tab is
// the Board, not its project thread.
function tabThread(
  tab: WorkspaceTab | undefined,
  activeThreadId: string | null,
  isBoard: boolean,
): string | null {
  if (!tab) return null;
  switch (tab.kind) {
    case "primary":
      return isBoard ? null : activeThreadId;
    case "projectthread":
      return activeThreadId;
    case "sidethread":
      return tab.sideThreadId ?? null;
    case "subagent":
      return tab.subThreadId ?? null;
    default:
      return null;
  }
}

// Threads on screen: the centre tab's and, while the side panel is
// open, its tab's. Joined into one string so the selector stays stable.
export function visibleThreadsKey(
  s: Pick<
    AppStore,
    | "activeThreadId"
    | "threadTabs"
    | "activeThreadTabId"
    | "panelTabs"
    | "activePanelTabId"
    | "sidePanelOpen"
  >,
  isBoard: boolean,
): string {
  const center = s.threadTabs.find((t) => t.id === s.activeThreadTabId);
  const side = s.sidePanelOpen
    ? s.panelTabs.find((t) => t.id === s.activePanelTabId)
    : undefined;
  const ids = [
    tabThread(center, s.activeThreadId, isBoard),
    tabThread(side, s.activeThreadId, isBoard),
  ].filter((id): id is string => id !== null);
  return [...new Set(ids)].join("\n");
}
