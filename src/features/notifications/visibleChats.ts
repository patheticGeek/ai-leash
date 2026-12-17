import type { AppStore } from "../../store";
import type { WorkspaceTab } from "../../store/panelSlice";

// The conversation a tab shows, if it shows one. A board's primary tab is
// the Board, not its project chat.
function tabChat(
  tab: WorkspaceTab | undefined,
  activeSessionId: string | null,
  isBoard: boolean,
): string | null {
  if (!tab) return null;
  switch (tab.kind) {
    case "primary":
      return isBoard ? null : activeSessionId;
    case "projectchat":
      return activeSessionId;
    case "sidechat":
      return tab.sideSessionId ?? null;
    case "subagent":
      return tab.subSessionId ?? null;
    default:
      return null;
  }
}

// Conversations on screen: the centre tab's and, while the side panel is
// open, its tab's. Joined into one string so the selector stays stable.
export function visibleChatsKey(
  s: Pick<
    AppStore,
    | "activeSessionId"
    | "chatTabs"
    | "activeChatTabId"
    | "panelTabs"
    | "activePanelTabId"
    | "sidePanelOpen"
  >,
  isBoard: boolean,
): string {
  const center = s.chatTabs.find((t) => t.id === s.activeChatTabId);
  const side = s.sidePanelOpen
    ? s.panelTabs.find((t) => t.id === s.activePanelTabId)
    : undefined;
  const ids = [
    tabChat(center, s.activeSessionId, isBoard),
    tabChat(side, s.activeSessionId, isBoard),
  ].filter((id): id is string => id !== null);
  return [...new Set(ids)].join("\n");
}
