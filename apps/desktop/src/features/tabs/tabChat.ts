import type { WorkspaceTab } from "../../store";

// The chat a tab shows, if it's a chat tab: what dragging it onto a
// composer (`TabDnd.tsx`) or its "Reference in chat" references. The Agent
// tab is the open chat, except on a project's board (`isBoard`), where it's
// the Board and the chat is the Project chat tab; a side chat or sub-agent
// tab is its own session.
export function tabChatId(
  tab: WorkspaceTab,
  activeSessionId: string | null,
  isBoard: boolean,
): string | null {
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
