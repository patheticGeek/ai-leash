import type { Thread } from "@ai-leash/core/types";
import { findThread, getThread } from "../../data/threads";
import { useAppStore } from "../../store";

const find = async (id: string) => {
  const thread = getThread(id);
  return thread ? { thread } : await findThread(id).catch(() => null);
};

// Opens a thread the app points at: a message's sender, a mentioned thread's
// chip, a Markdown thread link, a notification. A side thread and a sub-agent
// are shown in a tab of the thread they belong to, which is switched to first
// unless the tab is on screen already. A no-op for a thread that's gone.
export async function showThread(id: string): Promise<void> {
  if (activateTabOf(id)) return;
  const found = await find(id);
  const { thread } = found ?? {};
  if (thread && thread.mainThreadId === undefined) {
    await useAppStore.getState().openThread(id);
    return;
  }
  const subAgent = found && "subAgent" in found ? found.subAgent : undefined;
  const owner = thread ?? (await find(subAgent?.ownerThreadId ?? ""))?.thread;
  if (!owner || !(await openMainThread(owner))) return;
  // Its tab may have come back with the thread.
  if (activateTabOf(id)) return;
  const s = useAppStore.getState();
  if (thread) s.openPanelTab("sidethread", { sideThreadId: id });
  else s.openThreadTab(id, subAgent?.description || "Sub-agent");
}

function activateTabOf(id: string): boolean {
  const s = useAppStore.getState();
  const open = [...s.threadTabs, ...s.panelTabs].find(
    (t) =>
      (t.kind === "sidethread" && t.sideThreadId === id) ||
      (t.kind === "subagent" && t.subThreadId === id),
  );
  if (open) s.activateTab(open.id);
  return open !== undefined;
}

// Switches to a thread, or to the main one of a side thread. False when another
// switch started meanwhile and won: that one is left alone.
async function openMainThread(thread: Thread): Promise<boolean> {
  const main = thread.mainThreadId ?? thread.id;
  if (useAppStore.getState().activeThreadId !== main) {
    await useAppStore.getState().openThread(main);
  }
  return useAppStore.getState().activeThreadId === main;
}
