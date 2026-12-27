import type { Terminal } from "@xterm/xterm";

/** All that's in it, as copying it on the desktop gives: a line that only
 * wrapped is one. */
export function textOf(term: Terminal): string {
  const buffer = term.buffer.active;
  const lines: string[] = [];
  for (let i = 0; i < buffer.length; i++) {
    const line = buffer.getLine(i);
    if (!line) continue;
    const text = line.translateToString(true);
    if (line.isWrapped && lines.length > 0) lines[lines.length - 1] += text;
    else lines.push(text);
  }
  while (lines.at(-1) === "") lines.pop();
  return lines.join("\n");
}

/** xterm 6 doesn't scroll for a finger. A drag over it goes back through what
 * was said, and in a full-screen program (less, vim) it presses the arrows, as
 * a mouse wheel does there. Sideways it pans a terminal wider than the box. */
export function scrollByTouch(
  box: HTMLElement,
  term: Terminal,
  onScrolled: () => void,
): () => void {
  let lastY: number | null = null;
  let lastX = 0;
  // Less than a row, so far.
  let rest = 0;
  const start = (e: TouchEvent) => {
    lastY = e.touches.length === 1 ? e.touches[0].clientY : null;
    lastX = e.touches[0]?.clientX ?? 0;
    rest = 0;
  };
  const move = (e: TouchEvent) => {
    if (lastY === null) return;
    e.preventDefault();
    const x = e.touches[0].clientX;
    box.scrollLeft += lastX - x;
    lastX = x;
    const screen = term.element?.querySelector(".xterm-screen");
    const rowHeight = (screen?.clientHeight ?? 0) / term.rows;
    if (!rowHeight) return;
    const y = e.touches[0].clientY;
    rest += lastY - y;
    lastY = y;
    const rows = Math.trunc(rest / rowHeight);
    if (rows === 0) return;
    rest -= rows * rowHeight;
    if (term.buffer.active.type === "alternate") {
      const mode = term.modes.applicationCursorKeysMode ? "O" : "[";
      const arrow = `\x1b${mode}${rows < 0 ? "A" : "B"}`;
      term.input(arrow.repeat(Math.abs(rows)));
    } else term.scrollLines(rows);
    onScrolled();
  };
  box.addEventListener("touchstart", start, { passive: true });
  box.addEventListener("touchmove", move, { passive: false });
  return () => {
    box.removeEventListener("touchstart", start);
    box.removeEventListener("touchmove", move);
  };
}
