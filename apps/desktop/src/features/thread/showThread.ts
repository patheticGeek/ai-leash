import { fetchSubAgent } from "../../data/subAgents";
import { getThreads } from "../../data/threads";
import { useAppStore } from "../../store";

// Opens a thread the app points at (a message's sender, a mentioned thread's
// chip, and Task 147's Markdown thread links): a side thread open in a tab is
// brought forward there (its row is hidden, so it can't be opened as a
// thread of its own), a listed thread is switched to (`openThread`). A
// sub-agent isn't listed either: its transcript tab opens in the thread that
// spawned it, as the Sub-agents tab opens it (`openThreadTab`), switching to
// that thread first. A no-op for a thread that's gone.
export async function showThread(id: string): Promise<void> {
  const s = useAppStore.getState();
  const tabs = [...s.threadTabs, ...s.panelTabs];
  const open = tabs.find(
    (t) =>
      (t.kind === "sidethread" && t.sideThreadId === id) ||
      (t.kind === "subagent" && t.subThreadId === id),
  );
  if (open) {
    s.activateTab(open.id);
    return;
  }
  if (getThreads().some((c) => c.id === id)) {
    await s.openThread(id);
    return;
  }
  const subAgent = await fetchSubAgent(id).catch(() => null);
  if (!subAgent) return;
  const parent = subAgent.ownerThreadId;
  // A parent that isn't listed (none should be: side threads and sub-agents
  // don't spawn sub-agents) gets the tab in the thread on screen instead.
  if (getThreads().some((c) => c.id === parent)) {
    if (useAppStore.getState().activeThreadId !== parent) {
      await useAppStore.getState().openThread(parent);
    }
    // Another switch started meanwhile and won: leave it be.
    if (useAppStore.getState().activeThreadId !== parent) return;
  }
  useAppStore.getState().openThreadTab(id, subAgent.description || "Sub-agent");
}
