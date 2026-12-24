import { WebLinksAddon } from "@xterm/addon-web-links";
import type { Terminal } from "@xterm/xterm";
import { desktopUiHost } from "../app/uiHost";
import { isMacPlatform } from "./shortcuts";

/** Makes the web addresses in a terminal's output links, and the links
 * programs print (OSC 8): Ctrl+click (⌘+click on macOS) opens one in the
 * system browser. A plain click stays the terminal's, for selecting text. The
 * tooltip has the address, since an OSC 8 link's text can say anything. */
export function enableTerminalLinks(term: Terminal) {
  const isMac = isMacPlatform();
  const activate = (e: MouseEvent, url: string) => {
    if (isMac ? e.metaKey : e.ctrlKey) desktopUiHost.openExternal(url);
  };
  const hover = (_: MouseEvent, url: string) => {
    if (term.element) {
      term.element.title = `${url}\n${isMac ? "⌘" : "Ctrl"}+click to open`;
    }
  };
  const leave = () => term.element?.removeAttribute("title");
  // http and https only: xterm's own default for OSC 8.
  term.options.linkHandler = { activate, hover, leave };
  term.loadAddon(new WebLinksAddon(activate, { hover, leave }));
}
