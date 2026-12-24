import type { ActionSummary } from "@ai-leash/core/types";
import { terminalColors } from "@ai-leash/ui/panels";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { getPreferences } from "@/data/preferences";
import {
  DEFAULT_MONO_STACK,
  fontStack,
  watchTerminalFonts,
} from "./fontPreferences";
import { attachRunOutput } from "./runOutput";
import { terminalKeyFilter } from "./shortcuts";
import { api } from "./tauriApi";
import { enableTerminalLinks } from "./terminalLinks";
import { watchTerminalSize } from "./watchTerminalSize";
import { hoistXtermStyles } from "./xtermStyles";

// Each Action tab's xterm, by checkout + action, kept here rather than in
// `ActionTerminalTab` so it outlives the component — the same reason
// `terminalSessions.ts` keeps interactive terminals. Creating an xterm
// (`open` + the first `fit`) takes 400-600 ms in WebKitGTK, and the tab
// unmounts on every thread switch and every time it's hidden
// (`Pausable`), so building a fresh one on each mount made switching to a
// thread with an Action tab open take that much longer. Coming back now
// re-attaches the same terminal, still following its run's output.
//
// Unlike a shell, an action's process doesn't belong to the terminal (it
// runs on without it, and a new one is just a fresh snapshot of its run), so
// nothing is lost by dropping one: the least recently shown are disposed
// past `MAX_KEPT`, rather than tying their life to the tabs.
const MAX_KEPT = 8;

interface ActionTerminal {
  term: Terminal;
  // The action's current runs, read on each `sync` — the tab's latest copy.
  actions: ActionSummary[];
  // Not attached to any tab right now: the only ones eviction may drop.
  attached: boolean;
  sync: () => void;
  refit: () => void;
  dispose: () => void;
}

// Insertion order is recency: `attach` moves an entry to the end.
const terminals = new Map<string, ActionTerminal>();

function create(
  actionId: string,
  container: HTMLElement,
  actions: ActionSummary[],
): ActionTerminal {
  const term = new Terminal({
    convertEol: true,
    fontSize: getPreferences().codeFontSize,
    fontFamily: fontStack(getPreferences().codeFontFamily, DEFAULT_MONO_STACK),
    theme: terminalColors(container),
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.open(container);
  hoistXtermStyles(term);
  // Ctrl+K (the command palette) goes to the app, not the shell.
  term.attachCustomKeyEventHandler(terminalKeyFilter);
  enableTerminalLinks(term);

  // The live process to forward input/resizes to — null once it has ended.
  let livePtyId: string | null = null;
  let attachedRunId: string | null = null;
  let detachRun: (() => void) | null = null;
  // The size the process was last told, so a refit that didn't change it
  // sends nothing; a new run is told again (`sync` clears it).
  let ptySize = "";

  const refit = () => {
    // Hidden (a background tab is `display: none`, or detached): nothing to
    // measure, and fitting to it would squash the terminal to its minimum.
    const box = term.element?.parentElement;
    if (!box?.clientWidth || !box.clientHeight) return;
    const dims = fit.proposeDimensions();
    if (!dims || !(dims.cols > 0) || !(dims.rows > 0)) return;
    if (dims.cols !== term.cols || dims.rows !== term.rows) fit.fit();
    const size = `${term.cols}x${term.rows}`;
    if (livePtyId && size !== ptySize) {
      ptySize = size;
      api.terminalResize(livePtyId, term.cols, term.rows);
    }
  };
  const unwatchFonts = watchTerminalFonts(term, () => {
    // A font change keeps cols/rows but changes what fits — refit for real.
    if (term.element?.parentElement?.clientWidth) fit.fit();
    refit();
  });

  const entry: ActionTerminal = {
    term,
    actions,
    attached: false,
    refit,
    sync() {
      const action = entry.actions.find((a) => a.id === actionId);
      livePtyId = action?.running ? action.ptyId : null;
      const runId = action?.runId ?? null;
      if (runId === attachedRunId) return;
      detachRun?.();
      detachRun = null;
      attachedRunId = runId;
      term.reset();
      ptySize = "";
      if (runId) {
        detachRun = attachRunOutput(runId, (bytes) => term.write(bytes));
        refit();
      }
    },
    dispose() {
      unwatchFonts();
      detachRun?.();
      onData.dispose();
      term.dispose();
    },
  };
  const onData = term.onData((data) => {
    if (livePtyId) api.terminalWrite(livePtyId, data);
  });
  return entry;
}

/** Shows `actionId`'s terminal (for the checkout `checkoutPath`) in
 * `container`, creating it the first time. Returns `sync` (call it when the
 * actions list changes) and a `detach` that keeps the terminal for later. */
export function attachActionTerminal(
  checkoutPath: string,
  actionId: string,
  container: HTMLElement,
  actions: ActionSummary[],
): { sync: (actions: ActionSummary[]) => void; detach: () => void } {
  const key = `${checkoutPath}\0${actionId}`;
  let entry = terminals.get(key);
  if (entry) {
    terminals.delete(key);
    if (entry.term.element) container.appendChild(entry.term.element);
  } else {
    entry = create(actionId, container, actions);
  }
  terminals.set(key, entry);
  entry.attached = true;
  entry.actions = actions;
  entry.sync();
  entry.refit();
  const unwatchSize = watchTerminalSize(container, entry.refit);
  evict();

  const current = entry;
  return {
    sync(next) {
      current.actions = next;
      current.sync();
    },
    detach() {
      unwatchSize();
      current.attached = false;
      current.term.element?.remove();
      evict();
    },
  };
}

function evict() {
  for (const [key, entry] of terminals) {
    if (terminals.size <= MAX_KEPT) return;
    if (entry.attached) continue;
    terminals.delete(key);
    entry.dispose();
  }
}
