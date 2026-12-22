import { VStack } from "@astryxdesign/core/Stack";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { useEffect, useLayoutEffect, useRef } from "react";
import { getPreferences } from "@/data/preferences";
import "@xterm/xterm/css/xterm.css";
import {
  DEFAULT_MONO_STACK,
  fontStack,
  watchTerminalFonts,
} from "../../../lib/fontPreferences";
import { attachRunOutput } from "../../../lib/runOutput";
import { terminalKeyFilter } from "../../../lib/shortcuts";
import { api } from "../../../lib/tauriApi";
import { terminalStyles, terminalTheme } from "../../../lib/terminalTheme";

// A terminal showing one run's output (`run.rs`) rather than a shell of its
// own: an Action's current or last run (`ActionTerminalTab`) or an agent's
// background terminal (`BgTerminalTab`). Follows `runId`: a new run resets
// the terminal and attaches to it, and a finished run still shows its
// output (see `attachRunOutput` for how the snapshot and live chunks are
// stitched together without gaps or repeats). Typing and resizing reach the
// process only while `livePtyId` is set (it's running). `command`, when
// given, is echoed as the first line, like a shell prompt's (`$ npm test`),
// so the tab says what was run above its output; it's written here, not
// into the run's buffer, so what the agent reads back stays the output
// alone.
export default function RunTerminal({
  runId,
  livePtyId,
  command,
}: {
  runId: string | null;
  livePtyId: string | null;
  command?: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const refitRef = useRef<(() => void) | null>(null);
  const livePtyIdRef = useRef<string | null>(livePtyId);
  // A layout effect, so it's current before the passive effects below read it.
  useLayoutEffect(() => {
    livePtyIdRef.current = livePtyId;
  });

  useEffect(() => {
    if (!containerRef.current) return;
    const term = new Terminal({
      convertEol: true,
      fontSize: getPreferences().codeFontSize,
      fontFamily: fontStack(
        getPreferences().codeFontFamily,
        DEFAULT_MONO_STACK,
      ),
      theme: terminalTheme(containerRef.current),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(containerRef.current);
    // Ctrl+K (the command palette) goes to the app, not the process.
    term.attachCustomKeyEventHandler(terminalKeyFilter);
    fit.fit();
    termRef.current = term;

    const refit = () => {
      fit.fit();
      if (livePtyIdRef.current) {
        api.terminalResize(livePtyIdRef.current, term.cols, term.rows);
      }
    };
    refitRef.current = refit;
    const resizeObserver = new ResizeObserver(refit);
    resizeObserver.observe(containerRef.current);
    const unwatchFonts = watchTerminalFonts(term, refit);
    const onData = term.onData((data) => {
      if (livePtyIdRef.current) api.terminalWrite(livePtyIdRef.current, data);
    });

    return () => {
      resizeObserver.disconnect();
      unwatchFonts();
      onData.dispose();
      term.dispose();
      termRef.current = null;
      refitRef.current = null;
    };
  }, []);

  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    term.reset();
    if (!runId) return;
    // A dimmed `$`, then the command in the normal text colour.
    if (command) term.write(`\x1b[2m$\x1b[22m ${command}\r\n`);
    const detach = attachRunOutput(runId, (bytes) => term.write(bytes));
    refitRef.current?.();
    return detach;
  }, [runId, command]);

  // A process that just started gets the terminal's real size.
  useEffect(() => {
    if (livePtyId) refitRef.current?.();
  }, [livePtyId]);

  return <VStack ref={containerRef} xstyle={terminalStyles.host} />;
}
