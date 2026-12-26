import { TerminalBox } from "@ai-leash/ui/panels";
import { useEffect, useRef } from "react";
import "@xterm/xterm/css/xterm.css";
import { attachTerminalSession } from "../../../lib/terminalSessions";
import { useActiveCheckout } from "../../../lib/useActiveCheckout";
import { useAppStore } from "../../../store";

// Where a terminal tab's xterm is shown. The terminal itself (xterm and its
// shell) lives in `lib/terminalSessions.ts`, so unmounting this — switching
// to another thread — leaves the shell running; mounting it again
// shows the same terminal.
export default function TerminalPanel({
  tabId,
  initialCommand,
}: {
  /** The tab's id: its terminal, saved output and title are kept under it
   * (see `terminals.rs`). */
  tabId: string;
  /** Put at the prompt once the shell starts, without running it. */
  initialCommand?: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  // Both only read when the shell first starts. A new thread has no id.
  const threadId = useAppStore((s) => s.activeThreadId);
  const checkout = useActiveCheckout();

  // biome-ignore lint/correctness/useExhaustiveDependencies: attach once per mount — the terminal for this tab id is started on first attach and then only re-attached; threadId/checkout/initialCommand only matter that first time.
  useEffect(() => {
    if (!containerRef.current || !checkout) return;
    return attachTerminalSession(
      tabId,
      containerRef.current,
      threadId,
      checkout.ref,
      initialCommand,
    );
  }, []);

  return <TerminalBox ref={containerRef} />;
}
