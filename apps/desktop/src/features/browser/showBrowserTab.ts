import { useAppStore } from "../../store";
import { browserWindowTabs } from "../../store/panelSlice";

/** Brings a Browser tab forward, in the thread it's beside. */
export async function showBrowserTab(tabId: string): Promise<void> {
  const tabs = browserWindowTabs(useAppStore.getState());
  const owner = tabs.find((tab) => tab.tabId === tabId)?.threadId;
  if (!owner) return;
  if (useAppStore.getState().activeThreadId !== owner) {
    await useAppStore.getState().openThread(owner);
  }
  // A no-op if another thread was opened meanwhile.
  useAppStore.getState().activateTab(tabId);
}
