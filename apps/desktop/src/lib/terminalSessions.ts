import {
  type OpenedShell,
  openShell,
  watchTerminalSize,
} from "@ai-leash/client/terminals";
import type { CheckoutRef } from "@ai-leash/core/types";
import { terminalColors } from "@ai-leash/ui/panels";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { getPreferences, subscribePreferences } from "@/data/preferences";
import { useAppStore } from "../store";
import {
  DEFAULT_MONO_STACK,
  fontStack,
  watchTerminalFonts,
} from "./fontPreferences";
import { host } from "./host";
import { terminalKeyFilter } from "./shortcuts";
import { enableTerminalLinks } from "./terminalLinks";
import { hoistXtermStyles } from "./xtermStyles";

// Every interactive terminal tab's xterm, by tab id, which is its terminal's
// id on the host as well. They're kept here rather than in `TerminalPanel` so
// they outlive the component: switching threads unmounts the tab (its thread's
// tabs leave the screen), but its xterm keeps taking output, and coming back
// re-attaches the same one. The shell is the host's (`terminals.rs`), which
// keeps what it shows, and goes on when this page is loaded anew. It ends when
// its tab is closed (`endTerminal`, from `closeTab`), a phone closes it, its
// thread is deleted, or the app quits: on the next launch the tab starts
// another, below what the host saved of the last.

// This window, to the host: a shell has the size of whoever used it last.
const VIEWER = crypto.randomUUID();

// Typed at the prompt without a trailing newline, so it waits for the user to
// press Enter. Multi-line text goes in as a bracketed paste so its inner
// newlines don't submit line by line.
function typeAhead(command: string): string {
  return command.includes("\n") ? `\x1b[200~${command}\x1b[201~` : command;
}

// A tab title from a command: its first line, trimmed.
function commandTitle(command: string): string {
  return command.trim().split("\n")[0].trim();
}

const TITLE_SAVE_DELAY_MS = 1000;
// How long a terminal's size must hold still before its shell starts.
const START_SETTLE_MS = 150;
// The longest a resize waits for a saved cursor to be restored (see
// `cursorSavedAt`), for a program that saves it and never restores it.
const MAX_RESIZE_HOLD_MS = 2000;

interface TerminalSession {
  refit: () => void;
  /** Its tab is shown: the shell takes its size. */
  claim: () => void;
  retitle: () => void;
  /** Its draft became `threadId`, which the shell goes away with. */
  giveThread: (threadId: string) => void;
  term: Terminal;
  /** Drops its xterm. The shell goes on. Settles once it isn't starting. */
  dispose: () => Promise<void>;
}

const sessions = new Map<string, TerminalSession>();

function createSession(
  tabId: string,
  container: HTMLElement,
  threadId: string | null,
  checkout: CheckoutRef,
  initialCommand: string | undefined,
): TerminalSession {
  const term = new Terminal({
    convertEol: true,
    fontSize: getPreferences().codeFontSize,
    fontFamily: fontStack(getPreferences().codeFontFamily, DEFAULT_MONO_STACK),
    // Settings > Terminal > Scrollback; the host keeps as many lines.
    scrollback: getPreferences().terminalScrollbackLines,
    theme: terminalColors(container),
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.open(container);
  hoistXtermStyles(term);
  // Ctrl+K (the command palette) goes to the app, not the shell.
  term.attachCustomKeyEventHandler(terminalKeyFilter);
  enableTerminalLinks(term);
  fit.fit();

  let disposed = false;
  let shell: OpenedShell | undefined;
  let starting: Promise<unknown> | undefined;
  let title: string | undefined;
  let titleSaveTimer: ReturnType<typeof setTimeout> | undefined;
  // The tab shows the new title at once; the saved copy (for a restore, and
  // for the other devices' lists) waits until it settles, since shells retitle
  // on every prompt.
  const retitle = () => {
    useAppStore.getState().setTabTitle(tabId, title);
    clearTimeout(titleSaveTimer);
    titleSaveTimer = setTimeout(() => {
      if (title) saveTerminalTitle(tabId, title);
    }, TITLE_SAVE_DELAY_MS);
  };

  // The size that fits, while the terminal can be measured: on screen, in a
  // container with a size (a background tab's is `display: none`).
  const room = () => {
    const box = term.element?.parentElement;
    // Layout size, not computed style: a `display: none` box still reports
    // its styled height there.
    if (!term.element?.isConnected || !box?.clientWidth || !box.clientHeight) {
      return undefined;
    }
    const dims = fit.proposeDimensions();
    const isSize =
      !!dims &&
      Number.isFinite(dims.cols) &&
      Number.isFinite(dims.rows) &&
      dims.cols > 0 &&
      dims.rows > 0;
    return isSize ? dims : undefined;
  };
  // When a program last saved the cursor (ESC 7, or CSI s) without restoring
  // it yet (ESC 8 / CSI u). Prompt themes do that around a redraw: p10k's
  // instant prompt saves it at once, and restores it and erases below when
  // zsh has finished loading, a second or more later. A resize in between
  // reflows the screen under the saved position, the restore lands in the
  // wrong place, and the erase wipes the output above the prompt. So a resize
  // waits for the restore, up to `MAX_RESIZE_HOLD_MS`.
  let cursorSavedAt: number | null = null;
  let resizeHeld = false;
  let resizeHoldTimer: ReturnType<typeof setTimeout> | undefined;
  const releaseHeldResize = () => {
    cursorSavedAt = null;
    clearTimeout(resizeHoldTimer);
    if (!resizeHeld) return;
    resizeHeld = false;
    // After the parser has finished the chunk (the erase that follows the
    // restore belongs to the old size too).
    setTimeout(() => refit(), 0);
  };
  const onSaveCursor = () => {
    cursorSavedAt = Date.now();
    return false; // xterm still saves it
  };
  const onRestoreCursor = () => {
    releaseHeldResize();
    return false; // xterm still restores it
  };
  term.parser.registerEscHandler({ final: "7" }, onSaveCursor);
  term.parser.registerEscHandler({ final: "8" }, onRestoreCursor);
  // Without parameters: with them, CSI s sets left/right margins.
  term.parser.registerCsiHandler({ final: "s" }, (params) =>
    params.length === 0 || (params.length === 1 && params[0] === 0)
      ? onSaveCursor()
      : false,
  );
  term.parser.registerCsiHandler({ final: "u" }, (params) =>
    params.length === 0 || (params.length === 1 && params[0] === 0)
      ? onRestoreCursor()
      : false,
  );

  const start = ({ cols, rows }: { cols: number; rows: number }) => {
    const started = host.request("terminals.start", {
      terminalId: tabId,
      threadId: threadId ?? undefined,
      checkout,
      cols,
      rows,
      input: initialCommand && typeAhead(initialCommand),
      viewer: VIEWER,
    });
    starting = started.catch(() => {});
    return started;
  };
  const open = () => {
    shell = openShell(host, term, tabId, {
      viewer: VIEWER,
      measure: room,
      start,
      command: initialCommand ? commandTitle(initialCommand) || null : null,
      onInfo: (info) => {
        useAppStore.getState().setTerminalRunning(tabId, info.isBusy === true);
      },
      onTitle: (next) => {
        title = next;
        retitle();
      },
    });
  };

  let openTimer: ReturnType<typeof setTimeout> | undefined;
  const refit = () => {
    // Detached (its thread isn't on screen) or hidden: nothing to
    // measure.
    if (!room()) return;
    if (shell && cursorSavedAt !== null) {
      const waited = Date.now() - cursorSavedAt;
      if (waited < MAX_RESIZE_HOLD_MS) {
        resizeHeld = true;
        clearTimeout(resizeHoldTimer);
        resizeHoldTimer = setTimeout(
          releaseHeldResize,
          MAX_RESIZE_HOLD_MS - waited,
        );
        return;
      }
      cursorSavedAt = null;
    }
    if (shell) {
      shell.refit();
      return;
    }
    fit.fit();
    // The shell is opened, or started, at the terminal's real size, the first
    // time it has one. Started at xterm's 80x24 default and resized a moment
    // later, the prompt's own redraw for the new size (p10k and other themes
    // save the cursor, then restore it and erase below) restores a position
    // the resize moved, and erases the restored output above the new prompt.
    // It waits for the size to hold still (a panel opening or a tab switch
    // animates it) for the same reason.
    clearTimeout(openTimer);
    openTimer = setTimeout(() => {
      if (disposed || shell || !room()) return;
      fit.fit();
      open();
    }, START_SETTLE_MS);
  };
  const unwatchFonts = watchTerminalFonts(term, refit);
  const unwatchScrollback = subscribePreferences((next, prev) => {
    if (next.terminalScrollbackLines !== prev.terminalScrollbackLines) {
      term.options.scrollback = next.terminalScrollbackLines;
    }
  });

  return {
    term,
    refit,
    claim: () => shell?.claim(),
    retitle: () => {
      if (title) retitle();
    },
    giveThread: (id) => {
      threadId = id;
      // One that isn't started yet says so when it is.
      if (!shell) return;
      const { cols, rows } = term;
      host
        .request("terminals.start", {
          terminalId: tabId,
          threadId: id,
          checkout,
          cols,
          rows,
          viewer: VIEWER,
        })
        .catch(console.error);
    },
    dispose: async () => {
      disposed = true;
      clearTimeout(openTimer);
      clearTimeout(resizeHoldTimer);
      unwatchFonts();
      unwatchScrollback();
      shell?.stop();
      clearTimeout(titleSaveTimer);
      useAppStore.getState().setTerminalRunning(tabId, false);
      term.dispose();
      await starting;
    },
  };
}

/** Shows tab `tabId`'s terminal in `container`, starting its shell in
 * `checkout` the first time, unless it runs already. The returned detach keeps
 * the shell running. */
export function attachTerminalSession(
  tabId: string,
  container: HTMLElement,
  threadId: string | null,
  checkout: CheckoutRef,
  initialCommand: string | undefined,
): () => void {
  let session = sessions.get(tabId);
  if (!session) {
    session = createSession(
      tabId,
      container,
      threadId,
      checkout,
      initialCommand,
    );
    sessions.set(tabId, session);
  } else if (session.term.element) {
    container.appendChild(session.term.element);
    // Its title may have moved on while it was off screen.
    session.retitle();
    session.claim();
  }
  const { refit } = session;
  refit();
  return watchTerminalSize(container, refit);
}

/** Saves what tab `tabId` is titled, for when its terminal is restored. */
function saveTerminalTitle(tabId: string, title: string) {
  const params = { terminalId: tabId, title };
  // One that wasn't started yet has nothing to be restored.
  host.request("terminals.set_title", params).catch(() => {});
}

/** The user's name for tab `tabId`'s terminal, or none. */
export function saveTerminalName(tabId: string, name: string | undefined) {
  const params = { terminalId: tabId, name };
  // One that wasn't started yet is named when the host first lists it.
  host.request("terminals.set_name", params).catch(() => {});
}

/** The draft that tab `tabId` was opened in is thread `threadId` now. */
export function giveTerminalThread(tabId: string, threadId: string) {
  sessions.get(tabId)?.giveThread(threadId);
}

/** Drops tab `tabId`'s xterm. Its shell goes on. */
export function dropTerminal(tabId: string) {
  sessions.get(tabId)?.dispose();
  sessions.delete(tabId);
}

/** Ends tab `tabId`'s terminal, whether it was shown or not: its shell, its
 * xterm and what's saved of it. */
export async function endTerminal(tabId: string) {
  const session = sessions.get(tabId);
  sessions.delete(tabId);
  // Not while the host is starting it, or it would go on after this.
  await session?.dispose();
  await host.request("terminals.close", { terminalId: tabId });
}
