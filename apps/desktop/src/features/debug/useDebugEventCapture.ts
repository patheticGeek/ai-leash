import { useEffect } from "react";
import { usePreference } from "@/data/preferences";
import { host } from "@/lib/host";
import { useAppStore } from "../../store";

/**
 * Follows what every agent program is told and says (not just the open
 * thread's) into `debugEventLog`, but only while Settings > Debug's "Enable
 * debug mode" is on: the host gathers none of it for nobody. Lives at the top
 * level (`App.tsx`), not inside the devtools panel itself, so events keep
 * accumulating whether or not the panel is open; closing the panel only hides
 * the view.
 */
export function useDebugEventCapture() {
  const debugModeEnabled = usePreference("debugModeEnabled");
  const addDebugEvents = useAppStore((s) => s.addDebugEvents);
  const resetDebugState = useAppStore((s) => s.resetDebugState);

  useEffect(() => {
    // Turning debug mode off drops whatever was collected and closes the
    // panel — nothing captured is meant to outlive the toggle.
    if (!debugModeEnabled) {
      resetDebugState();
      return;
    }
    return host.subscribe(
      "agent_messages",
      {},
      {
        onState: () => {},
        onEvents: (events) =>
          addDebugEvents(events.flatMap(({ messages }) => messages)),
        onError: console.error,
      },
    );
  }, [debugModeEnabled, addDebugEvents, resetDebugState]);
}
