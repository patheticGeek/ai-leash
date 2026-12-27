import type { Action, CheckoutRef } from "@ai-leash/core/types";
import { runState } from "@ai-leash/core/workspace";
import { runAction, stopAction } from "../../data/actions";
import { useAppStore } from "../../store";

// Runs an Action of `checkout` and shows its output tab, or stops it while it
// runs.
export function useToggleAction(checkout: CheckoutRef | undefined) {
  const openPanelTab = useAppStore((s) => s.openPanelTab);
  return async (action: Action) => {
    if (!checkout) return;
    if (runState(action).isRunning) {
      await stopAction(checkout, action.id);
    } else {
      await runAction(checkout, action.id);
      openPanelTab("action", { path: action.id, label: action.name });
    }
  };
}
