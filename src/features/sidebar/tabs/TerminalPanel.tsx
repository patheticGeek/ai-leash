import { VStack } from "@astryxdesign/core/Stack";
import { useEffect, useRef } from "react";
import "@xterm/xterm/css/xterm.css";
import { attachTerminalSession } from "../../../lib/terminalSessions";
import { terminalStyles } from "../../../lib/terminalTheme";
import { useAppStore } from "../../../store";

// Where a terminal tab's xterm is shown. The terminal itself (xterm and its
// shell) lives in `lib/terminalSessions.ts`, so unmounting this — switching
// to another conversation — leaves the shell running; mounting it again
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
  // Null in a new thread — the shell then opens in the checkout it's
  // showing (see `pty_spawn`). Only read when the shell first starts.
  const sessionId = useAppStore((s) => s.activeSessionId);
  const hasDraft = useAppStore((s) => s.draft !== null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: attach once per mount — the terminal for this tab id is started on first attach and then only re-attached; sessionId/initialCommand only matter that first time.
  useEffect(() => {
    if (!containerRef.current || (!sessionId && !hasDraft)) return;
    return attachTerminalSession(
      tabId,
      containerRef.current,
      sessionId,
      initialCommand,
    );
  }, []);

  return <VStack ref={containerRef} xstyle={terminalStyles.host} />;
}
