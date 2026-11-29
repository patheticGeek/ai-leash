import { listen } from "@tauri-apps/api/event";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { getPreferences, subscribePreferences } from "@/data/preferences";
import { useAppStore } from "../store";
import {
  DEFAULT_MONO_STACK,
  fontStack,
  watchTerminalFonts,
} from "./fontPreferences";
import { terminalKeyFilter } from "./shortcuts";
import { api, type TerminalStatus } from "./tauriApi";
import { terminalTheme } from "./terminalTheme";

// Every interactive terminal tab's xterm and shell, by tab id, kept here
// rather than in `TerminalPanel` so they outlive the component: switching
// conversations unmounts the tab (its conversation's tabs leave the screen),
// but the shell keeps running and its xterm keeps taking output, and coming
// back re-attaches the same terminal. A terminal ends only when its tab is
// closed (`disposeTerminalSession`, from `closeTab`), its conversation is
// deleted, or the app quits (the backend writes its output then, and the tab
// gets it back on the next launch — see `terminals.rs`).

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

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

interface TitleParts {
  osc: string | null;
  status: TerminalStatus | null;
  restored: string | null;
  command: string | null;
}

// The tab's automatic title, most specific first: what the shell or a
// program set (OSC 0/2), the program running now, the title the tab had
// before a restart (until the new shell says otherwise), the command it was
// opened with, then the cwd.
function autoTitle(t: TitleParts): string | undefined {
  return (
    t.osc ||
    (t.status?.running ? t.status.program : null) ||
    t.restored ||
    t.command ||
    t.status?.cwd ||
    undefined
  );
}

interface TerminalSession {
  term: Terminal;
  refit: () => void;
  retitle: () => void;
  dispose: () => void;
}

const sessions = new Map<string, TerminalSession>();

function createSession(
  tabId: string,
  container: HTMLElement,
  sessionId: string | null,
  initialCommand: string | undefined,
): TerminalSession {
  const term = new Terminal({
    convertEol: true,
    fontSize: getPreferences().codeFontSize,
    fontFamily: fontStack(getPreferences().codeFontFamily, DEFAULT_MONO_STACK),
    // Settings > Terminal > Scrollback; the backend saves as many lines.
    scrollback: getPreferences().terminalScrollbackLines,
    theme: terminalTheme(container),
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.open(container);
  // Ctrl+K (the command palette) goes to the app, not the shell.
  term.attachCustomKeyEventHandler(terminalKeyFilter);
  fit.fit();

  let ptyId: string | null = null;
  let disposed = false;
  // Set once `pty://{id}/exit` fires — stops forwarding keystrokes/resizes
  // to a process that's no longer there.
  let exited = false;
  // While a restored session's old output is parsed: xterm's replies to its
  // queries and the titles it set are dropped.
  let replaying = false;
  const unlisten: (() => void)[] = [];

  const titleParts: TitleParts = {
    osc: null,
    status: null,
    restored: null,
    command: initialCommand ? commandTitle(initialCommand) || null : null,
  };
  let titleSaveTimer: ReturnType<typeof setTimeout> | undefined;
  let saveTitle: (() => void) | null = null;
  // The tab shows the new title at once; the saved copy (for a restore)
  // waits until it settles, since shells retitle on every prompt.
  const retitle = () => {
    useAppStore.getState().setTabTitle(tabId, autoTitle(titleParts));
    clearTimeout(titleSaveTimer);
    saveTitle = () => {
      saveTitle = null;
      const state = useAppStore.getState();
      const tab = [...state.chatTabs, ...state.panelTabs].find(
        (t) => t.id === tabId,
      );
      const title = tab?.userTitle || autoTitle(titleParts);
      if (title) api.terminalSetTitle(tabId, title);
    };
    titleSaveTimer = setTimeout(() => saveTitle?.(), TITLE_SAVE_DELAY_MS);
  };

  // Whether the terminal can be measured: on screen, in a container with a
  // size (a background tab's is `display: none`).
  const isMeasurable = () => {
    const box = term.element?.parentElement;
    // Layout size, not computed style: a `display: none` box still reports
    // its styled height there.
    if (!term.element?.isConnected || !box?.clientWidth || !box.clientHeight) {
      return false;
    }
    const dims = fit.proposeDimensions();
    return (
      !!dims &&
      Number.isFinite(dims.cols) &&
      Number.isFinite(dims.rows) &&
      dims.cols > 0 &&
      dims.rows > 0
    );
  };
  let started = false;
  let startTimer: ReturnType<typeof setTimeout> | undefined;
  const refit = () => {
    // Detached (its conversation isn't on screen) or hidden: nothing to
    // measure.
    if (!isMeasurable()) return;
    fit.fit();
    // The shell starts at the terminal's real size, the first time it has
    // one. Started at xterm's 80x24 default and resized a moment later, the
    // prompt's own redraw for the new size (p10k and other themes save the
    // cursor, then restore it and erase below) restores a position the
    // resize moved, and erases the restored output above the new prompt.
    // It waits for the size to hold still (a panel opening or a tab switch
    // animates it) for the same reason.
    if (!started) {
      clearTimeout(startTimer);
      startTimer = setTimeout(() => {
        if (disposed || started || !isMeasurable()) return;
        fit.fit();
        started = true;
        void start();
      }, START_SETTLE_MS);
      return;
    }
    if (ptyId && !exited) api.ptyResize(ptyId, term.cols, term.rows);
  };
  const unwatchFonts = watchTerminalFonts(term, refit);
  const unwatchScrollback = subscribePreferences((next, prev) => {
    if (next.terminalScrollbackLines !== prev.terminalScrollbackLines) {
      term.options.scrollback = next.terminalScrollbackLines;
    }
  });

  const start = async () => {
    const spawned = await api.ptySpawn(sessionId, term.cols, term.rows, tabId);
    const id = spawned.id;
    if (disposed) {
      api.ptyKill(id);
      return;
    }
    ptyId = id;
    if (spawned.restored) {
      // Queued ahead of the new shell's output (xterm writes in order).
      replaying = true;
      term.write(base64ToBytes(spawned.restored), () => {
        replaying = false;
      });
      titleParts.restored = spawned.title;
      retitle();
    } else if (initialCommand) {
      // Only on a new terminal: a restored one already typed it once.
      api.ptyWrite(id, typeAhead(initialCommand));
    }
    // Empty titles don't count: the last real one stays.
    term.onTitleChange((title) => {
      const trimmed = title.trim();
      if (replaying || !trimmed) return;
      titleParts.osc = trimmed;
      titleParts.restored = null;
      retitle();
    });
    term.onData((data) => {
      if (!exited && !replaying) api.ptyWrite(id, data);
    });
    const listeners = await Promise.all([
      listen<string>(`pty://${id}/data`, (e) => {
        term.write(base64ToBytes(e.payload));
      }),
      listen<TerminalStatus>(`pty://${id}/status`, (e) => {
        titleParts.status = e.payload;
        if (e.payload.running) titleParts.restored = null;
        useAppStore.getState().setTerminalRunning(tabId, e.payload.running);
        retitle();
      }),
      // The shell itself ended (`exit`, a crash): say so. A closed tab
      // unlistens before killing it, so it never gets here.
      listen(`pty://${id}/exit`, () => {
        exited = true;
        useAppStore.getState().setTerminalRunning(tabId, false);
        term.write("\r\n\x1b[90m[process exited]\x1b[0m\r\n");
      }),
    ]);
    if (disposed) {
      for (const u of listeners) u();
    } else {
      unlisten.push(...listeners);
    }
  };

  return {
    term,
    refit,
    retitle: () => {
      if (titleParts.osc || titleParts.status || titleParts.restored) {
        retitle();
      }
    },
    dispose: () => {
      disposed = true;
      clearTimeout(startTimer);
      unwatchFonts();
      unwatchScrollback();
      for (const u of unlisten) u();
      clearTimeout(titleSaveTimer);
      useAppStore.getState().setTerminalRunning(tabId, false);
      if (ptyId) api.ptyKill(ptyId);
      term.dispose();
    },
  };
}

/** Shows tab `tabId`'s terminal in `container`, starting its shell the first
 * time. The returned detach keeps the shell running. */
export function attachTerminalSession(
  tabId: string,
  container: HTMLElement,
  sessionId: string | null,
  initialCommand: string | undefined,
): () => void {
  let session = sessions.get(tabId);
  if (!session) {
    session = createSession(tabId, container, sessionId, initialCommand);
    sessions.set(tabId, session);
  } else if (session.term.element) {
    container.appendChild(session.term.element);
    // Its title may have moved on while it was off screen.
    session.retitle();
  }
  const { refit } = session;
  refit();
  const resizeObserver = new ResizeObserver(refit);
  resizeObserver.observe(container);
  return () => resizeObserver.disconnect();
}

/** Ends tab `tabId`'s terminal: kills its shell and drops its xterm. */
export function disposeTerminalSession(tabId: string) {
  const session = sessions.get(tabId);
  if (!session) return;
  sessions.delete(tabId);
  session.dispose();
}
