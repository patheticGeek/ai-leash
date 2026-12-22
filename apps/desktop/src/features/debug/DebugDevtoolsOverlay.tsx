import { DebugEventsPanel } from "@ai-leash/ui/panels";
import { usePreference } from "@/data/preferences";
import { useThreads } from "@/data/threads";
import { debugEventsSnapshot, useAppStore } from "../../store";
import { useDebugEventCapture } from "./useDebugEventCapture";
import { useFloatingDebugPanel } from "./useFloatingDebugPanel";

/**
 * The always-mounted (but usually invisible) devtools overlay: the ACP
 * Events panel, styled after React Query Devtools. Its toggle icon lives in
 * the centre's top band (`CentreBandEnd` in `TopBar.tsx`), not here — this
 * only renders the panel itself, gated on Settings > Debug's "Enable debug
 * mode" and the icon's open/closed state; event capture itself
 * (`useDebugEventCapture`) runs regardless of whether the panel is currently
 * open, so toggling the panel never drops anything already collected; only
 * turning debug mode off does.
 *
 * Free-floating rather than docked to a screen edge — `useFloatingDebugPanel`
 * persists its own position and size, draggable by its header and resizable
 * from its corner, so it can sit anywhere over the rest of the app instead
 * of always covering the right-hand tool panel.
 */
export default function DebugDevtoolsOverlay() {
  useDebugEventCapture();

  const debugModeEnabled = usePreference("debugModeEnabled");
  const debugPanelOpen = useAppStore((s) => s.debugPanelOpen);
  if (!debugModeEnabled || !debugPanelOpen) return null;
  return <OpenPanel />;
}

function OpenPanel() {
  const eventsVersion = useAppStore((s) => s.debugEventsVersion);
  const clearDebugEvents = useAppStore((s) => s.clearDebugEvents);
  const setDebugPanelOpen = useAppStore((s) => s.setDebugPanelOpen);
  const activeThreadId = useAppStore((s) => s.activeThreadId);
  const threads = useThreads();
  const { onDragStart, onResizeStart, ...frame } = useFloatingDebugPanel();
  return (
    <DebugEventsPanel
      events={debugEventsSnapshot(eventsVersion)}
      titles={Object.fromEntries(threads.map((c) => [c.id, c.title]))}
      activeThreadId={activeThreadId}
      frame={frame}
      onClear={clearDebugEvents}
      onClose={() => setDebugPanelOpen(false)}
      onDragStart={onDragStart}
      onResizeStart={onResizeStart}
    />
  );
}
