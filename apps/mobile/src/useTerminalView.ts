import { watchTerminalSize } from "@ai-leash/client/terminals";
import { terminalColors, terminalFont } from "@ai-leash/ui/panels";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useCallback, useEffect, useState } from "react";
import { scrollByTouch, textOf } from "./terminalView";

/** As many lines back as the desktop's terminals go by default (Settings >
 * Terminal > Scrollback). */
const SCROLLBACK_LINES = 5000;

/** An xterm for as long as `boxRef`'s element is there. */
export function useTerminalView({ isReadOnly }: { isReadOnly: boolean }) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [term, setTerm] = useState<Terminal | null>(null);
  const [isAtEnd, setIsAtEnd] = useState(true);

  useEffect(() => {
    if (!box) return;
    const font = terminalFont(box);
    const term = new Terminal({
      convertEol: true,
      disableStdin: isReadOnly,
      scrollback: SCROLLBACK_LINES,
      theme: terminalColors(box),
      ...font,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(box);
    // A tap on one that's only read mustn't bring up the keyboard.
    if (isReadOnly) term.textarea?.setAttribute("inputmode", "none");
    const refit = () => {
      const size = fit.proposeDimensions();
      if (size && size.cols > 0 && size.rows > 0) fit.fit();
    };
    refit();
    const unwatchSize = watchTerminalSize(box, refit);
    const follow = () => {
      const { viewportY, baseY } = term.buffer.active;
      setIsAtEnd(viewportY >= baseY);
    };
    const following = [term.onScroll(follow), term.onWriteParsed(follow)];
    const untouch = scrollByTouch(box, term, follow);
    let isGone = false;
    // It measured a fallback font if the code font wasn't loaded yet.
    void document.fonts?.ready.then(() => {
      if (isGone || !font.fontFamily) return;
      term.options.fontFamily = `${font.fontFamily}, monospace`;
      refit();
    });
    setTerm(term);
    return () => {
      isGone = true;
      unwatchSize();
      untouch();
      for (const one of following) one.dispose();
      term.dispose();
      setTerm(null);
    };
  }, [box, isReadOnly]);

  const scrollToEnd = useCallback(() => {
    term?.scrollToBottom();
    setIsAtEnd(true);
  }, [term]);
  const text = useCallback(() => (term ? textOf(term) : ""), [term]);

  return { boxRef: setBox, term, isAtEnd, scrollToEnd, text };
}
