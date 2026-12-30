import { showRun } from "@ai-leash/client/terminals";
import { TerminalBox, terminalColors } from "@ai-leash/ui/panels";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { useEffect, useRef } from "react";
import { getPreferences } from "@/data/preferences";
import "@xterm/xterm/css/xterm.css";
import {
  DEFAULT_MONO_STACK,
  fontStack,
  watchTerminalFonts,
} from "../../../lib/fontPreferences";
import { host } from "../../../lib/host";
import { terminalKeyFilter } from "../../../lib/shortcuts";
import { enableTerminalLinks } from "../../../lib/terminalLinks";

// A terminal showing what runs, or ran, in the host's terminal `terminalId`
// rather than a shell of its own: an agent's background terminal
// (`BgTerminalTab`).
export default function RunTerminal({
  terminalId,
}: {
  terminalId: string | null;
}) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    const term = new Terminal({
      convertEol: true,
      fontSize: getPreferences().codeFontSize,
      fontFamily: fontStack(
        getPreferences().codeFontFamily,
        DEFAULT_MONO_STACK,
      ),
      theme: terminalColors(containerRef.current),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(containerRef.current);
    // Ctrl+K (the command palette) goes to the app, not the process.
    term.attachCustomKeyEventHandler(terminalKeyFilter);
    enableTerminalLinks(term);

    let run: ReturnType<typeof showRun> | undefined;
    const refit = () => {
      fit.fit();
      run?.tellSize();
    };
    if (terminalId !== null) {
      run = showRun(host, term, terminalId, { onRunning: refit });
    }
    refit();
    const resizeObserver = new ResizeObserver(refit);
    resizeObserver.observe(containerRef.current);
    const unwatchFonts = watchTerminalFonts(term, refit);

    return () => {
      resizeObserver.disconnect();
      unwatchFonts();
      run?.stop();
      term.dispose();
    };
  }, [terminalId]);

  return <TerminalBox ref={containerRef} />;
}
