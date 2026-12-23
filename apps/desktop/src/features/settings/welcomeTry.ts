import type { WelcomeTry } from "@ai-leash/ui/settings";
import { pickProjectFolder } from "@/app/projectActions";
import { ACTIONS_PREFILL } from "@/lib/newThreadHints";
import { useAppStore } from "@/store";
import { PROJECT_THREAD_TAB_ID } from "@/store/panelSlice";

const MOCKUP_PREFILL =
  "Show me two different mockups for a habit tracker's home screen";
const PLAN_PREFILL = "Break this into tasks on the board: ";

/**
 * Sets up what a welcome card offers, up to the message box: nothing is sent.
 * All but the mockup need a project, the open one or else a folder the user
 * picks; cancelling that changes nothing. `onStart` runs once it's going ahead
 * (to close the dialog before the message box takes the focus).
 */
export async function tryWelcomeFeature(
  feature: WelcomeTry,
  onStart: () => void,
): Promise<void> {
  const store = useAppStore.getState;
  if (feature === "mockup") {
    onStart();
    await store().startNewProjectlessThread();
    store().prefillComposer(null, MOCKUP_PREFILL);
    return;
  }
  const open = store().projectRoot;
  const root = open ?? (await pickProjectFolder());
  if (!root) return;
  onStart();
  // Lists it in the nav panel, on a new thread there.
  if (!open) await store().addProject(root);
  if (feature === "plan") {
    await store().openProjectBoard(root);
    store().activateTab(PROJECT_THREAD_TAB_ID);
    store().prefillComposer(store().activeThreadId, PLAN_PREFILL);
    return;
  }
  if (open) await store().startNewThread(root);
  store().prefillComposer(null, ACTIONS_PREFILL);
}
