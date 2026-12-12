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
import { type ActionSummary, api } from "../../../lib/tauriApi";
import { terminalStyles, terminalTheme } from "../../../lib/terminalTheme";
import { useActiveCheckoutPath } from "../../../lib/useActiveCheckoutPath";
import { useActions } from "../../actions/useActions";

// Shows an Action's current or most recent run rather than spawning one —
// unlike TerminalPanel, the process (if any) was started from the Actions
// tab or by an agent's run_action. Follows the action's `runId`: a new run
// (a fresh Run after a Stop) resets the terminal and attaches to it, and a
// finished run still shows its output (see `attachRunOutput` for how the
// snapshot and live chunks are stitched together without gaps or repeats).
// Typing and resizing only reach the process while it's running.
export default function ActionTerminalTab({ actionId }: { actionId: string }) {
  // Actions/their run status are scoped to a checkout path (see
  // `actions.rs`'s `run_key` doc comment), not a session id — this tab only
  // ever exists as part of the focused conversation's own panel tabs, so
  // its resolved checkout is always the right one to ask.
  const checkoutPath = useActiveCheckoutPath();
  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  // The live process to forward input/resizes to — null once it has ended.
  const livePtyIdRef = useRef<string | null>(null);
  const attachedRunIdRef = useRef<string | null>(null);
  const detachRef = useRef<(() => void) | null>(null);
  const syncRef = useRef<(() => void) | null>(null);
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
    // Ctrl+K (the command palette) goes to the app, not the shell.
    term.attachCustomKeyEventHandler(terminalKeyFilter);
    fit.fit();
    termRef.current = term;
    fitRef.current = fit;

    // The size the process was last told, so a refit that didn't change it
    // sends nothing; a new run is told again (`sync` clears it).
    let ptySize = "";
    const refit = () => {
      // Hidden (a background tab is `display: none`): nothing to measure,
      // and fitting to it would squash the terminal to its minimum.
      const box = containerRef.current;
      if (!box?.clientWidth || !box.clientHeight) return;
      const dims = fit.proposeDimensions();
      if (!dims || !(dims.cols > 0) || !(dims.rows > 0)) return;
      fit.fit();
      const size = `${term.cols}x${term.rows}`;
      if (livePtyIdRef.current && size !== ptySize) {
        ptySize = size;
        api.ptyResize(livePtyIdRef.current, term.cols, term.rows);
      }
    };
    // At most one refit per frame: dragging a pane edge fires the observer
    // many times a frame, and each fit measures and reflows the terminal.
    let frame = 0;
    const resizeObserver = new ResizeObserver(() => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        refit();
      });
    });
    resizeObserver.observe(containerRef.current);
    const unwatchFonts = watchTerminalFonts(term, refit);

    let disposed = false;

    function sync() {
      if (disposed) return;
      const action = actionsRef.current.find((a) => a.id === actionId);
      livePtyIdRef.current = action?.running ? action.ptyId : null;
      const runId = action?.runId ?? null;
      if (runId === attachedRunIdRef.current) return;
      detachRef.current?.();
      detachRef.current = null;
      attachedRunIdRef.current = runId;
      term.reset();
      ptySize = "";
      if (runId) {
        detachRef.current = attachRunOutput(runId, (bytes) =>
          term.write(bytes),
        );
        refit();
      }
    }

    syncRef.current = sync;
    sync();

    const onData = term.onData((data) => {
      if (livePtyIdRef.current) api.ptyWrite(livePtyIdRef.current, data);
    });

    return () => {
      disposed = true;
      syncRef.current = null;
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      unwatchFonts();
      detachRef.current?.();
      detachRef.current = null;
      attachedRunIdRef.current = null;
      onData.dispose();
      term.dispose();
    };
  }, [actionId, checkoutPath]);

  // Re-derive attach/detach whenever the shared actions list changes (a
  // `run://status` event patched it).
  // biome-ignore lint/correctness/useExhaustiveDependencies: syncRef is a ref; actionsData is the actual trigger
  useEffect(() => {
    syncRef.current?.();
  }, [actionsData]);

  return <VStack ref={containerRef} xstyle={terminalStyles.host} />;
}
