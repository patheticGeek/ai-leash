import { useAppStore } from "../../store";

// Opens a chat the app points at (a message's sender, a referenced chat's
// chip, and Task 147's Markdown chat links): a side chat open in a tab is
// brought forward there (its row is hidden, so it can't be opened as a
// chat of its own), any other chat is switched to (`openConversation`, a
// no-op for one that's gone).
export function openChat(id: string): void {
  const s = useAppStore.getState();
  const side = [...s.chatTabs, ...s.panelTabs].find(
    (t) => t.kind === "sidechat" && t.sideSessionId === id,
  );
  if (side) s.activateTab(side.id);
  else void s.openConversation(id);
}
