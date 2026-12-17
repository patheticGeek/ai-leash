import type { Terminal } from "@xterm/xterm";

/**
 * Moves the `<style>` elements xterm puts inside its own element (its
 * theme, its cell dimensions, its scrollbar) into `<head>`, once, after
 * `term.open`. Their rules are scoped by class
 * (`.xterm-dom-renderer-owner-N`), so they apply the same from there.
 *
 * Left inside, every move of the terminal's element (re-attaching a kept
 * terminal to a new tab container, a tab dragged between panes) removes and
 * re-inserts three stylesheets, and WebKit restyles the whole document for
 * it: 130-250 ms per conversation switch with a terminal tab open. xterm
 * keeps references to the elements and still updates and removes them
 * (`dispose`) wherever they are.
 */
export function hoistXtermStyles(term: Terminal) {
  for (const style of term.element?.querySelectorAll("style") ?? []) {
    document.head.appendChild(style);
  }
}
