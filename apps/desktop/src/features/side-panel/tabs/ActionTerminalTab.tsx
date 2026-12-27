import { TerminalBox } from "@ai-leash/ui/panels";
import { useEffect, useRef } from "react";
import "@xterm/xterm/css/xterm.css";
import { attachActionTerminal } from "../../../lib/actionTerminals";
import { useActions } from "../../actions/useActions";

// Shows an Action's current or most recent run rather than starting one —
// unlike TerminalPanel, the process (if any) was started from the Actions
// tab or by an agent's run_action. A new run resets the terminal and attaches
// to it, and a finished one still shows its output. The xterm itself outlives
// this component — see `lib/actionTerminals.ts`.
export default function ActionTerminalTab({ actionId }: { actionId: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  // This tab only ever exists as part of the focused thread's own panel tabs,
  // so its checkout is always the right one to ask.
  const { actions, checkout } = useActions();
  const checkoutPath = checkout?.path;
  const run = actions.find((action) => action.id === actionId)?.run;
  const terminalId = run?.terminalId ?? null;
  const showRef = useRef<((terminalId: string | null) => void) | null>(null);

  useEffect(() => {
    if (!containerRef.current || !checkoutPath) return;
    const { show, detach } = attachActionTerminal(
      checkoutPath,
      actionId,
      containerRef.current,
    );
    showRef.current = show;
    return () => {
      showRef.current = null;
      detach();
    };
  }, [actionId, checkoutPath]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: another terminal is told which run it shows, too.
  useEffect(() => {
    showRef.current?.(terminalId);
  }, [terminalId, actionId, checkoutPath]);

  return <TerminalBox ref={containerRef} />;
}
