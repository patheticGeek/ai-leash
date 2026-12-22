import { useEffect } from "react";
import { getThreads, useThreadSummary } from "../../data/threads";
import { api } from "../../lib/tauriApi";
import { useTauriEvent } from "../../lib/useTauriEvent";
import { useAppStore } from "../../store";
import { PRIMARY_TAB_ID, PROJECT_THREAD_TAB_ID } from "../../store/panelSlice";
import { visibleThreadsKey } from "./visibleThreads";

// Opens the thread a clicked notification was about, on the tab that shows
// it: a project's Project thread tab (its primary tab is the Board), else
// the Agent tab, where its prompts and its sub-agents' are answered. A side
// thread has no row of its own, so it opens the thread whose tabs hold it,
// on that tab.
async function openFromNotification(threadId: string) {
  const store = useAppStore.getState();
  const thread = getThreads().find((c) => c.id === threadId);
  if (thread) {
    if (store.activeThreadId !== threadId) {
      await store.openThread(threadId);
    }
    // Another switch may have won while this one awaited.
    const now = useAppStore.getState();
    if (now.activeThreadId !== threadId) return;
    now.activateTab(
      thread.role === "project" ? PROJECT_THREAD_TAB_ID : PRIMARY_TAB_ID,
    );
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
// are on screen, so it doesn't notify about them, and opens the thread a
// clicked notification names.
export function useNotifications() {
  const activeThreadId = useAppStore((s) => s.activeThreadId);
  const isBoard = useThreadSummary(activeThreadId)?.role === "project";
  const key = useAppStore((s) => visibleThreadsKey(s, isBoard));
  useEffect(() => {
    void api.setVisibleThreads(key ? key.split("\n") : []);
  }, [key]);
  useTauriEvent<{ threadId: string }>("notification://open", ({ threadId }) => {
    void openFromNotification(threadId);
  });
}
