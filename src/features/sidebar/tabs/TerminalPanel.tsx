import { VStack } from "@astryxdesign/core/Stack";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { useEffect, useRef } from "react";
import { getPreferences } from "@/data/preferences";
import "@xterm/xterm/css/xterm.css";
import { listen } from "@tauri-apps/api/event";
import {
  DEFAULT_MONO_STACK,
  fontStack,
  watchTerminalFonts,
} from "../../../lib/fontPreferences";
import { terminalKeyFilter } from "../../../lib/shortcuts";
import { api, type TerminalStatus } from "../../../lib/tauriApi";
import { terminalStyles, terminalTheme } from "../../../lib/terminalTheme";
import { useAppStore } from "../../../store";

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

// The tab's automatic title, most specific first: what the shell or a
// program set (OSC 0/2), the program running now, the title the tab had
// before a restore (until the new shell says otherwise), the command it was
// opened with, then the cwd.
function autoTitle(t: {
  osc: string | null;
  status: TerminalStatus | null;
  restored: string | null;
  command: string | null;
}): string | undefined {
  return (
    t.osc ||
    (t.status?.running ? t.status.program : null) ||
    t.restored ||
    t.command ||
    t.status?.cwd ||
    undefined
  );
}

export default function TerminalPanel({
  tabId,
  initialCommand,
}: {
  /** The tab's id: its output and title are kept under it across sessions
   * (see `terminals.rs`). */
  tabId: string;
  /** Put at the prompt once the shell starts, without running it. */
  initialCommand?: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  // Null in a new thread — the shell then opens in the checkout it's
  // showing (see `pty_spawn`).
  const sessionId = useAppStore((s) => s.activeSessionId);
  const hasDraft = useAppStore((s) => s.draft !== null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: mount-once — spawns one PTY for this tab's lifetime. sessionId can't actually change under a mounted TerminalPanel: switching conversations replaces panelTabs wholesale (see openConversation/startNewConversation in conversationSlice.ts), which unmounts every terminal tab via its key rather than updating this one in place.
  useEffect(() => {
    if (!containerRef.current || (!sessionId && !hasDraft)) return;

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

    let ptyId: string | null = null;
    let disposed = false;
    // Set once `pty://{id}/exit` fires — stops forwarding keystrokes/resizes
    // to a process that's no longer there to receive them (harmless either
    // way, `pty_write`/`pty_resize` just error on a missing id, but there's
    // no point making the round trip).
    let exited = false;
    let unlistenData: (() => void) | undefined;
    let unlistenExit: (() => void) | undefined;
    let unlistenStatus: (() => void) | undefined;
    let replaying = false;

    const titleParts = {
      osc: null as string | null,
      status: null as TerminalStatus | null,
      restored: null as string | null,
      command: initialCommand ? commandTitle(initialCommand) || null : null,
    };
    let titleSaveTimer: ReturnType<typeof setTimeout> | undefined;
    let saveTitle: (() => void) | null = null;
    // The tab shows the new title at once; the saved copy (for a restore and
    // Recent terminals) waits until it settles, since shells retitle on every
    // prompt.
    const retitle = () => {
      const { setTabTitle } = useAppStore.getState();
      setTabTitle(tabId, autoTitle(titleParts));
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

    (async () => {
      const spawned = await api.ptySpawn(
        sessionId,
        term.cols,
        term.rows,
        tabId,
        initialCommand,
      );
      const id = spawned.id;
      if (disposed) {
        api.ptyKill(id);
        return;
      }
      ptyId = id;
      if (spawned.restored) {
        // Queued ahead of the new shell's output (xterm writes in order).
        // Until it's parsed, replies xterm makes to the old output's queries
        // and titles the old output set are dropped (`replaying`).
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
      unlistenData = await listen<string>(`pty://${id}/data`, (e) => {
        term.write(base64ToBytes(e.payload));
      });
      unlistenStatus = await listen<TerminalStatus>(
        `pty://${id}/status`,
        (e) => {
          titleParts.status = e.payload;
          if (e.payload.running) titleParts.restored = null;
          useAppStore.getState().setTerminalRunning(tabId, e.payload.running);
          retitle();
        },
      );
      // Previously unlistened-to anywhere, so the shell dying (crash, `exit`
      // typed by the user, killed externally) just went silent with no
      // indication anything happened — see `pty.rs`'s `exit_event` doc
      // comment for why a deliberate close (this same tab's own unmount)
      // never reaches this handler.
      unlistenExit = await listen(`pty://${id}/exit`, () => {
        exited = true;
        useAppStore.getState().setTerminalRunning(tabId, false);
        term.write("\r\n\x1b[90m[process exited]\x1b[0m\r\n");
      });
      term.onData((data) => {
        if (!exited && !replaying) api.ptyWrite(id, data);
      });
    })();

    const refit = () => {
      fit.fit();
      if (ptyId && !exited) api.ptyResize(ptyId, term.cols, term.rows);
    };
    const resizeObserver = new ResizeObserver(refit);
    resizeObserver.observe(containerRef.current);
    const unwatchFonts = watchTerminalFonts(term, refit);

    return () => {
      disposed = true;
      resizeObserver.disconnect();
      unwatchFonts();
      unlistenData?.();
      unlistenExit?.();
      unlistenStatus?.();
      clearTimeout(titleSaveTimer);
      saveTitle?.();
      useAppStore.getState().setTerminalRunning(tabId, false);
      if (ptyId) api.ptyKill(ptyId);
      term.dispose();
    };
  }, []);

  return <VStack ref={containerRef} xstyle={terminalStyles.host} />;
}
