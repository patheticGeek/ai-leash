import type { WorkspaceTab } from "../../store";

// The thread a tab shows, if it's a thread tab: what dragging it onto a
// composer (`TabDnd.tsx`) or its "Mention in thread". The Agent
// tab is the open thread, except on a project's board (`isBoard`), where it's
// the Board and the thread is the Project thread tab; a side thread or sub-agent
// tab is its own thread.
export function tabThreadId(
  tab: WorkspaceTab,
  activeThreadId: string | null,
  isBoard: boolean,
): string | null {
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

// The thread whose waiting approval or question marks this tab. Not a
// sub-agent's tab: what a sub-agent asks is answered in the thread it works
// for, so that thread's tab is marked.
export function tabAttentionThreadId(
  tab: WorkspaceTab,
  activeThreadId: string | null,
  isBoard: boolean,
): string | null {
  return tab.kind === "subagent"
    ? null
    : tabThreadId(tab, activeThreadId, isBoard);
}
