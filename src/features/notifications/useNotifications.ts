import { useEffect } from "react";
import { getConversations, useConversation } from "../../data/conversations";
import { api } from "../../lib/tauriApi";
import { useTauriEvent } from "../../lib/useTauriEvent";
import { useAppStore } from "../../store";
import { visibleChatsKey } from "./visibleChats";

// Opens the chat a clicked notification was about. A side chat has no row
// of its own, so it opens the chat whose tabs hold it, on that tab.
async function openFromNotification(conversationId: string) {
  const store = useAppStore.getState();
  if (getConversations().some((c) => c.id === conversationId)) {
    if (store.activeSessionId !== conversationId) {
      await store.openConversation(conversationId);
    }
    return;
  }
  const states = {
    ...store.chatStateByConversation,
    ...store.panelStateByConversation,
  };
  for (const hostId of Object.keys(states)) {
    const tabs = [
      ...(store.chatStateByConversation[hostId]?.chatTabs ?? []),
      ...(store.panelStateByConversation[hostId]?.panelTabs ?? []),
    ];
    const tab = tabs.find(
      (t) => t.kind === "sidechat" && t.sideSessionId === conversationId,
    );
    if (!tab) continue;
    if (store.activeSessionId !== hostId) {
      await store.openConversation(hostId);
    }
    useAppStore.getState().activateTab(tab.id);
    return;
  }
}

// Desktop notifications (`notifications.rs`): tells the backend which chats
// are on screen, so it doesn't notify about them, and opens the chat a
// clicked notification names.
export function useNotifications() {
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const isBoard = useConversation(activeSessionId)?.role === "project";
  const key = useAppStore((s) => visibleChatsKey(s, isBoard));
  useEffect(() => {
    void api.setVisibleChats(key ? key.split("\n") : []);
  }, [key]);
  useTauriEvent<{ conversationId: string }>(
    "notification://open",
    ({ conversationId }) => {
      void openFromNotification(conversationId);
    },
  );
}
