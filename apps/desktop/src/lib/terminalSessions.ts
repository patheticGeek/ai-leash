import type { CheckoutRef, TerminalStatus } from "@ai-leash/core/types";
import { terminalColors } from "@ai-leash/ui/panels";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { FitAddon } from "@xterm/addon-fit";
import { SerializeAddon } from "@xterm/addon-serialize";
import { Terminal } from "@xterm/xterm";
import { getPreferences, subscribePreferences } from "@/data/preferences";
import { useAppStore } from "../store";
import {
  DEFAULT_MONO_STACK,
  fontStack,
  watchTerminalFonts,
} from "./fontPreferences";
import { terminalKeyFilter } from "./shortcuts";
import { api } from "./tauriApi";
import { enableTerminalLinks } from "./terminalLinks";
import { watchTerminalSize } from "./watchTerminalSize";
import { hoistXtermStyles } from "./xtermStyles";

// Every interactive terminal tab's xterm and shell, by tab id, kept here
// rather than in `TerminalPanel` so they outlive the component: switching
// threads unmounts the tab (its thread's tabs leave the screen),
// but the shell keeps running and its xterm keeps taking output, and coming
// back re-attaches the same terminal. A terminal ends only when its tab is
// closed (`disposeTerminalSession`, from `closeTab`), its thread is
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
// The longest a resize waits for a saved cursor to be restored (see
// `cursorSavedAt`), for a program that saves it and never restores it.
const MAX_RESIZE_HOLD_MS = 2000;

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

// How often a terminal whose output changed saves it; it also saves when
// the window closes.
const SAVE_EVERY_MS = 5000;
// The most the window waits on those last saves before closing anyway.
const CLOSE_SAVE_TIMEOUT_MS = 1500;

// The line under a restored terminal's old output.
function restoredDivider(endedAt: number | null): string {
  const when = endedAt
    ? new Date(endedAt * 1000).toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "an earlier session";
  return `\x1b[0m\r\n\x1b[2m— restored from ${when}; previous session ended —\x1b[0m\r\n`;
}

interface TerminalSession {
  term: Terminal;
  refit: () => void;
  retitle: () => void;
  dispose: () => void;
  /** Saves its output if it changed since the last save. */
  save: () => Promise<void>;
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
    // Settings > Terminal > Scrollback; the backend saves as many lines.
    scrollback: getPreferences().terminalScrollbackLines,
    theme: terminalColors(container),
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  // Its saved output is a snapshot of what it shows (lines with their
  // colours, no cursor moves), not the shell's raw output: replayed at
  // another size, a prompt theme's raw redraws land in the wrong place and
  // their erases wipe the lines above.
  const serializer = new SerializeAddon();
  term.loadAddon(serializer);
  // New output since the last save. Only the live shell's output counts, so
  // a terminal that was restored but hasn't started (its tab not shown yet)
  // never overwrites its saved output with an empty one.
  let dirty = false;
  term.open(container);
  hoistXtermStyles(term);
  // Ctrl+K (the command palette) goes to the app, not the shell.
  term.attachCustomKeyEventHandler(terminalKeyFilter);
  enableTerminalLinks(term);
  fit.fit();

  let ptyId: string | null = null;
  let disposed = false;
  // Set once `pty://{id}/exit` fires — stops forwarding keystrokes/resizes
  // to a process that's no longer there.
  let exited = false;
  // While a restored thread's old output is parsed: xterm's replies to its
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
      const tab = [...state.threadTabs, ...state.panelTabs].find(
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
  // When a program last saved the cursor (ESC 7, or CSI s) without restoring
  // it yet (ESC 8 / CSI u). Prompt themes do that around a redraw: p10k's
  // instant prompt saves it at once, and restores it and erases below when
  // zsh has finished loading, a second or more later. A resize in between
  // reflows the screen under the saved position, the restore lands in the
  // wrong place, and the erase wipes the output above the prompt (the
  // restored output, after a restart). So a resize waits for the restore,
  // up to `MAX_RESIZE_HOLD_MS`.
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
    // The old output's saves are long over.
    if (!replaying) cursorSavedAt = Date.now();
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

  let started = false;
  let startTimer: ReturnType<typeof setTimeout> | undefined;
  const refit = () => {
    // Detached (its thread isn't on screen) or hidden: nothing to
    // measure.
    if (!isMeasurable()) return;
    if (started && cursorSavedAt !== null) {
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
    resizePty();
  };
  // The size the shell was last told, so a refit that didn't change it (most
  // of a pane drag's frames, in whole cells) sends nothing.
  let ptySize = "";
  const resizePty = () => {
    if (!ptyId || exited) return;
    const size = `${term.cols}x${term.rows}`;
    if (size === ptySize) return;
    ptySize = size;
    api.terminalResize(ptyId, term.cols, term.rows);
  };
  const unwatchFonts = watchTerminalFonts(term, refit);
  const unwatchScrollback = subscribePreferences((next, prev) => {
    if (next.terminalScrollbackLines !== prev.terminalScrollbackLines) {
      term.options.scrollback = next.terminalScrollbackLines;
    }
  });

  const start = async () => {
    const spawnSize = `${term.cols}x${term.rows}`;
    const spawned = await api.terminalSpawn(
      threadId,
      checkout,
      term.cols,
      term.rows,
      tabId,
    );
    const id = spawned.id;
    if (disposed) {
      api.terminalKill(id);
      return;
    }
    ptyId = id;
    ptySize = spawnSize;
    // Resized while it was starting.
    resizePty();
    if (spawned.restored) {
      // Queued ahead of the new shell's output (xterm writes in order).
      replaying = true;
      term.write(base64ToBytes(spawned.restored));
      term.write(restoredDivider(spawned.restoredEndedAt), () => {
        replaying = false;
      });
      titleParts.restored = spawned.title;
      retitle();
    } else if (initialCommand) {
      // Only on a new terminal: a restored one already typed it once.
      api.terminalWrite(id, typeAhead(initialCommand));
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
      if (!exited && !replaying) api.terminalWrite(id, data);
    });
    const listeners = await Promise.all([
      listen<string>(`pty://${id}/data`, (e) => {
        // Changed once xterm has parsed it: a save in between would
        // serialize the screen without it and then think it was saved.
        term.write(base64ToBytes(e.payload), () => {
          dirty = true;
        });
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

  const save = async () => {
    if (!dirty || disposed) return;
    dirty = false;
    const output = serializer.serialize({
      scrollback: getPreferences().terminalScrollbackLines,
      excludeAltBuffer: true,
      excludeModes: true,
    });
    await api.terminalSaveOutput(tabId, output).catch(() => {
      dirty = true;
    });
  };

  return {
    term,
    refit,
    save,
    retitle: () => {
      if (titleParts.osc || titleParts.status || titleParts.restored) {
        retitle();
      }
    },
    dispose: () => {
      disposed = true;
      clearTimeout(startTimer);
      clearTimeout(resizeHoldTimer);
      unwatchFonts();
      unwatchScrollback();
      for (const u of unlisten) u();
      clearTimeout(titleSaveTimer);
      useAppStore.getState().setTerminalRunning(tabId, false);
      if (ptyId) api.terminalKill(ptyId);
      term.dispose();
    },
  };
}

let saverStarted = false;
function saveAll(): Promise<void> {
  return Promise.all([...sessions.values()].map((s) => s.save())).then(
    () => undefined,
  );
}

// One timer for every terminal, and a last save when the window closes (the
// app quitting ends the shells; their output comes back next launch).
function startSaver() {
  if (saverStarted) return;
  saverStarted = true;
  setInterval(() => void saveAll(), SAVE_EVERY_MS);
  if (!isTauri()) return;
  void getCurrentWindow().onCloseRequested(async () => {
    await Promise.race([
      saveAll(),
      new Promise((resolve) => setTimeout(resolve, CLOSE_SAVE_TIMEOUT_MS)),
    ]);
  });
}

/** Shows tab `tabId`'s terminal in `container`, starting its shell in
 * `checkout` the first time. The returned detach keeps the shell running. */
export function attachTerminalSession(
  tabId: string,
  container: HTMLElement,
  threadId: string | null,
  checkout: CheckoutRef,
  initialCommand: string | undefined,
): () => void {
  let session = sessions.get(tabId);
  if (!session) {
    startSaver();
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
  }
  const { refit } = session;
  refit();
  return watchTerminalSize(container, refit);
}

/** Ends tab `tabId`'s terminal: kills its shell and drops its xterm. */
export function disposeTerminalSession(tabId: string) {
  const session = sessions.get(tabId);
  if (!session) return;
  sessions.delete(tabId);
  session.dispose();
}
