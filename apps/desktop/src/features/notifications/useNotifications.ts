import type { PanelId } from "@ai-leash/ui/settings";
import { useEffect } from "react";
import { getThreads, useThreadSummary } from "../../data/threads";
import { api } from "../../lib/tauriApi";
import { useTauriEvent } from "../../lib/useTauriEvent";
import { useAppStore } from "../../store";
import { visibleThreadsKey } from "./visibleThreads";

// Opens the thread a clicked notification was about. A side thread has no row
// of its own, so it opens the thread whose tabs hold it, on that tab.
async function openFromNotification(threadId: string) {
  const store = useAppStore.getState();
  if (getThreads().some((c) => c.id === threadId)) {
    if (store.activeThreadId !== threadId) {
      await store.openThread(threadId);
    }
    return;
  }
  const states = {
    ...store.threadTabsByThread,
    ...store.panelStateByThread,
  };
  for (const hostId of Object.keys(states)) {
    const tabs = [
      ...(store.threadTabsByThread[hostId]?.threadTabs ?? []),
      ...(store.panelStateByThread[hostId]?.panelTabs ?? []),
    ];
    const tab = tabs.find(
      (t) => t.kind === "sidethread" && t.sideThreadId === threadId,
    );
    if (!tab) continue;
    if (store.activeThreadId !== hostId) {
      await store.openThread(hostId);
    }
    useAppStore.getState().activateTab(tab.id);
    return;
  }
}

// Desktop notifications (`notifications.rs`): tells the backend which threads
// are on screen, so it doesn't notify about them, and opens the thread or the
// Settings panel a clicked notification names.
export function useNotifications() {
  const activeThreadId = useAppStore((s) => s.activeThreadId);
  const isBoard = useThreadSummary(activeThreadId)?.role === "project";
  const key = useAppStore((s) => visibleThreadsKey(s, isBoard));
  useEffect(() => {
    void api.setVisibleThreads(key ? key.split("\n") : []);
  }, [key]);
  useTauriEvent<{ threadId: string } | { settingsPanel: PanelId }>(
    "notification://open",
    (target) => {
      if ("threadId" in target) void openFromNotification(target.threadId);
      else useAppStore.getState().openSettings(target.settingsPanel);
    },
  );
}
