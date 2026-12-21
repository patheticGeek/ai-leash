import { getConversations } from "../../data/conversations";
import { fetchSubAgent } from "../../data/subAgents";
import { useAppStore } from "../../store";

// Opens a chat the app points at (a message's sender, a referenced chat's
// chip, and Task 147's Markdown chat links): a side chat open in a tab is
// brought forward there (its row is hidden, so it can't be opened as a
// chat of its own), a listed chat is switched to (`openConversation`). A
// sub-agent isn't listed either: its transcript tab opens in the chat that
// spawned it, as the Sub agents tab opens it (`openChatTab`), switching to
// that chat first. A no-op for a chat that's gone.
export async function openChat(id: string): Promise<void> {
  const s = useAppStore.getState();
  const tabs = [...s.chatTabs, ...s.panelTabs];
  const open = tabs.find(
    (t) =>
      (t.kind === "sidechat" && t.sideSessionId === id) ||
      (t.kind === "subagent" && t.subSessionId === id),
  );
  if (open) {
    s.activateTab(open.id);
    return;
  }
  if (getConversations().some((c) => c.id === id)) {
    await s.openConversation(id);
    return;
  }
  const subAgent = await fetchSubAgent(id).catch(() => null);
  if (!subAgent) return;
  const parent = subAgent.parentSessionId;
  // A parent that isn't listed (none should be: side chats and sub-agents
  // don't spawn sub-agents) gets the tab in the chat on screen instead.
  if (getConversations().some((c) => c.id === parent)) {
    if (useAppStore.getState().activeSessionId !== parent) {
      await useAppStore.getState().openConversation(parent);
    }
    // Another switch started meanwhile and won: leave it be.
    if (useAppStore.getState().activeSessionId !== parent) return;
  }
  useAppStore.getState().openChatTab(id, subAgent.description || "Sub-agent");
}
