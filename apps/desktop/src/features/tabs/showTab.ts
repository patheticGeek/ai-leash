import { useAppStore } from "../../store";
import { tabAreaOf, threadOfTab } from "../../store/panelSlice";

/** Brings a tab forward, switching to the thread it's beside. False when there
 * is no such tab. */
export async function showTab(tabId: string): Promise<boolean> {
  const s = useAppStore.getState();
  if (!tabAreaOf(s, tabId)) {
    const owner = threadOfTab(s, tabId);
    if (!owner) return false;
    await s.openThread(owner);
  }
  // A no-op if another thread was opened meanwhile.
  useAppStore.getState().activateTab(tabId);
  return true;
}
