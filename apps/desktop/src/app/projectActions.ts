import { open } from "@tauri-apps/plugin-dialog";
import { useAppStore } from "../store";

/** Asks for a folder; null if cancelled. */
export async function pickProjectFolder(): Promise<string | null> {
  const dir = await open({ directory: true, multiple: false });
  return typeof dir === "string" ? dir : null;
}

/** Asks for a folder and adds it as a project (no-op if cancelled). */
export async function pickAndAddProject() {
  const dir = await pickProjectFolder();
  if (dir) await useAppStore.getState().addProject(dir);
}

// Starts a fresh thread directly in whatever project is currently open — no
// project picker here (see `NewThreadHero.tsx`'s "New thread in <project ▾>"
// heading for changing *which* project a still-fresh new thread
// targets instead). With no project open it starts one with no project,
// whose picker can still choose one. Used by the nav panel's New thread item
// and Ctrl+N.
export async function startNewThread() {
  const { projectRoot, startNewThread } = useAppStore.getState();
  await startNewThread(projectRoot);
}
