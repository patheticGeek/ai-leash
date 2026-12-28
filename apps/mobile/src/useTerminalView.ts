import { watchTerminalSize } from "@ai-leash/client/terminals";
import { terminalColors, terminalFont } from "@ai-leash/ui/panels";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { scrollByTouch, textOf } from "./terminalView";

/** As many lines back as the desktop's terminals go by default (Settings >
 * Terminal > Scrollback). */
const SCROLLBACK_LINES = 5000;

/** An xterm for as long as `boxRef`'s element is there. */
export function useTerminalView({ isReadOnly }: { isReadOnly: boolean }) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [term, setTerm] = useState<Terminal | null>(null);
  const [isAtEnd, setIsAtEnd] = useState(true);
  const fitter = useRef<FitAddon | null>(null);
  // Set where something else decides the size, as for a shell, which may have
  // another device's: it's told when the box or the font changes.
  const refitBy = useRef<(() => void) | null>(null);
  // The size that fits the box, while that can be measured.
  const measure = useCallback(() => {
    const size = fitter.current?.proposeDimensions();
    return size && size.cols > 0 && size.rows > 0 ? size : undefined;
  }, []);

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
    const addon = new FitAddon();
    term.loadAddon(addon);
    fitter.current = addon;
    term.open(box);
    // A tap on one that's only read mustn't bring up the keyboard.
    if (isReadOnly) term.textarea?.setAttribute("inputmode", "none");
    // As wide as its columns, which may be more than fit: it pans to them.
    if (term.element) {
      term.element.style.width = "max-content";
      term.element.style.minWidth = "100%";
      // Its hidden textarea stays where the cursor was, which would keep the
      // box wide after the terminal shrinks.
      term.element.style.overflow = "hidden";
    }
    const refit = () => {
      if (refitBy.current) refitBy.current();
      else if (measure()) addon.fit();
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
      fitter.current = null;
      term.dispose();
      setTerm(null);
    };
  }, [box, isReadOnly, measure]);

  const scrollToEnd = useCallback(() => {
    term?.scrollToBottom();
    setIsAtEnd(true);
  }, [term]);
  const text = useCallback(() => (term ? textOf(term) : ""), [term]);
  // What a shell passes in to take over refitting, and `null` to give it back.
  const setRefit = useCallback((refit: (() => void) | null) => {
    refitBy.current = refit;
  }, []);

  return {
    boxRef: setBox,
    term,
    isAtEnd,
    scrollToEnd,
    text,
    measure,
    setRefit,
  };
}
