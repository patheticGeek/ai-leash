import { VStack } from "@astryxdesign/core/Stack";
import { useEffect, useLayoutEffect, useRef } from "react";
import "@xterm/xterm/css/xterm.css";
import { attachActionTerminal } from "../../../lib/actionTerminals";
import type { ActionSummary } from "../../../lib/tauriApi";
import { terminalStyles } from "../../../lib/terminalTheme";
import { useActiveCheckoutPath } from "../../../lib/useActiveCheckoutPath";
import { useActions } from "../../actions/useActions";

// Shows an Action's current or most recent run rather than spawning one —
// unlike TerminalPanel, the process (if any) was started from the Actions
// tab or by an agent's run_action. Follows the action's `runId`: a new run
// (a fresh Run after a Stop) resets the terminal and attaches to it, and a
// finished run still shows its output (see `attachRunOutput` for how the
// snapshot and live chunks are stitched together without gaps or repeats).
// Typing and resizing only reach the process while it's running. The xterm
// itself outlives this component — see `lib/actionTerminals.ts`.

export default function ActionTerminalTab({ actionId }: { actionId: string }) {
  // Actions/their run status are scoped to a checkout path (see
  // `actions.rs`'s `run_key` doc comment), not a session id — this tab only
  // ever exists as part of the focused conversation's own panel tabs, so
  // its resolved checkout is always the right one to ask.
  const checkoutPath = useActiveCheckoutPath();
  const containerRef = useRef<HTMLDivElement>(null);
  const syncRef = useRef<((actions: ActionSummary[]) => void) | null>(null);
  const actionsRef = useRef<ActionSummary[]>([]);

  // The same event-fed `qk.actions(checkoutPath)` cache entry every other
  // Actions view reads — a run starting (new `runId`) or ending re-renders
  // this and re-runs `sync` below.
  const { actions: actionsData } = useActions();
  // A layout effect, so it's current before the passive effects below read it.
  useLayoutEffect(() => {
    actionsRef.current = actionsData;
  });

  useEffect(() => {
    if (!containerRef.current || !checkoutPath) return;
    const { sync, detach } = attachActionTerminal(
      checkoutPath,
      actionId,
      containerRef.current,
      actionsRef.current,
    );
    syncRef.current = sync;
    return () => {
      syncRef.current = null;
      detach();
    };
  }, [actionId, checkoutPath]);

  // Re-derive attach/detach whenever the shared actions list changes (a
  // `run://status` event patched it).
  useEffect(() => {
    syncRef.current?.(actionsData);
  }, [actionsData]);

  return <VStack ref={containerRef} xstyle={terminalStyles.host} />;
}
