import type { ActionSummary } from "@ai-leash/core/types";
import { api } from "../../lib/tauriApi";
import { useAppStore } from "../../store";

// Runs an Action in `checkoutPath` and shows its output tab, or stops it
// while it runs.
export function useToggleAction(checkoutPath: string | null) {
  const openPanelTab = useAppStore((s) => s.openPanelTab);
  return async (action: ActionSummary) => {
    if (!checkoutPath) return;
    if (action.running) {
      await api.stopAction(checkoutPath, action.id);
    } else {
      await api.runAction(checkoutPath, action.id);
      openPanelTab("action", { path: action.id, label: action.name });
    }
  };
}
