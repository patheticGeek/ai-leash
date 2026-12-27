// The Browser tabs' pages, by tab id. A page lives in a browser that Rust runs
// (`crates/core/src/browser`): this keeps what's known about it, passes on what
// the user does to it, and fetches its pictures while its tab is on screen.
// Module-level, so a page outlives its view (a tab, thread or panel switch only
// hides it) until `closeBrowserPage`.

import type {
  BrowserBlocked,
  BrowserInput,
  BrowserPageSize,
  BrowserState,
  BrowserView,
} from "@ai-leash/core/types";
import type { PagePicture } from "@ai-leash/ui/panels";
import { readPicture } from "./browserPicture";
import { createInOrder } from "./inOrder";
import { api } from "./tauriApi";

/** An address asked for whose page isn't there yet. */
interface Pending {
  url: string;
  /** The page's address when it was asked for. */
  from: string;
  hasStarted: boolean;
}

/** What a tab's view shows; a new object on every change. */
export interface BrowserPage {
  /** Null until Rust has said something about it in this run. */
  state: BrowserState | null;
  pending: Pending | null;
  /** The pointer's shape over the page, a CSS keyword. */
  cursor: string;
  /** Another number: another page, for a tab whose page can end before it does
   * (an agent's). */
  run: number;
}

type Draw = (picture: PagePicture) => Promise<void>;

interface Entry {
  page: BrowserPage;
  /** Loads go one at a time, each after the one before was answered. */
  loads: ReturnType<typeof createInOrder>;
  /** So do shows and hides, or a tab could end up as it was before the last. */
  places: ReturnType<typeof createInOrder>;
  /** The page's size; null while its tab is off screen. */
  view: BrowserView | null;
  /** Settles once it has been in one: what it opens in depends on the screen. */
  hasView: Promise<void>;
  setHasView: () => void;
  draw: Draw | null;
  /** Whoever fetches the pictures now; another, or nobody, ends the last. */
  pictures: object | null;
  /** What's to be sent as soon as what was sent has arrived. */
  inputs: BrowserInput[];
  isSending: boolean;
  isClosed: boolean;
  /** Goes up with every load and every state that comes in, so a load's reply
   * that has been overtaken isn't taken for news. */
  version: number;
}

const EMPTY: BrowserPage = {
  state: null,
  pending: null,
  cursor: "default",
  run: 0,
};
let runs = 0;

const entries = new Map<string, Entry>();
// Tab ids are never used twice. A closed tab's view may measure once more
// before it goes, which mustn't start its page over.
const closed = new Set<string>();
const listeners = new Set<() => void>();

function entryOf(tabId: string): Entry {
  let entry = entries.get(tabId);
  if (!entry) {
    let setHasView = () => {};
    const hasView = new Promise<void>((resolve) => {
      setHasView = resolve;
    });
    entry = {
      page: { ...EMPTY, run: ++runs },
      loads: createInOrder(),
      places: createInOrder(),
      view: null,
      hasView,
      setHasView,
      draw: null,
      pictures: null,
      inputs: [],
      isSending: false,
      isClosed: false,
      version: 0,
    };
    entries.set(tabId, entry);
  }
  return entry;
}

const report = (tabId: string) => (e: unknown) =>
  console.error(`Browser tab ${tabId}:`, e);

export function subscribeBrowserPages(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getBrowserPage(tabId: string): BrowserPage {
  return entries.get(tabId)?.page ?? EMPTY;
}

function change(entry: Entry, patch: Partial<BrowserPage>) {
  if (entry.isClosed) return;
  entry.page = { ...entry.page, ...patch };
  for (const listener of listeners) listener();
}

/** Where the user went was refused, so there's no page to show for it. */
export function refusedPage(state: BrowserState | null): BrowserBlocked | null {
  return state?.blocked && !state.blocked.isInPage ? state.blocked : null;
}

/** Whether there's a page to show, or one on its way: not a new tab, nor one
 * that shows why there's none. */
export function hasPage({ state, pending }: BrowserPage): boolean {
  if (pending) return true;
  if (!state || state.error !== null || refusedPage(state)) return false;
  return state.url !== "" || state.isLoading;
}

function settle(pending: Pending | null, state: BrowserState): Pending | null {
  if (!pending) return null;
  const isDone =
    state.error !== null ||
    refusedPage(state) !== null ||
    state.url !== pending.from ||
    (pending.hasStarted && !state.isLoading);
  if (isDone) return null;
  return state.isLoading ? { ...pending, hasStarted: true } : pending;
}

function setState(entry: Entry, state: BrowserState) {
  change(entry, { state, pending: settle(entry.page.pending, state) });
}

/** The page's news (`browser://event`). One that's closed, or that no view has
 * shown yet, is nobody's, but for an agent's: its thread shows it, too. */
export function receiveBrowserState(state: BrowserState) {
  const entry = state.agent ? entryOf(state.tabId) : entries.get(state.tabId);
  if (!entry) return;
  entry.version++;
  setState(entry, state);
}

/** An agent's page is gone. Its tab stays, for the next one. */
export function receiveBrowserClosed(tabId: string) {
  const entry = entries.get(tabId);
  if (!entry) return;
  entries.delete(tabId);
  entry.isClosed = true;
  entry.pictures = null;
  for (const listener of listeners) listener();
}

export function receiveBrowserCursor(tabId: string, cursor: string) {
  const entry = entries.get(tabId);
  if (entry) change(entry, { cursor });
}

function load(tabId: string, url: string, run: () => Promise<BrowserState>) {
  const entry = entryOf(tabId);
  const { state } = entry.page;
  const from = state?.url ?? "";
  // Going to the page that's shown may be over without a word from Rust (a
  // `#part` of it), so there's nothing to wait for.
  const isShown = url === from && hasPage({ ...entry.page, pending: null });
  change(entry, {
    pending: isShown ? null : { url, from, hasStarted: false },
  });
  void entry.loads(async () => {
    await entry.hasView;
    if (entry.isClosed) return;
    const version = ++entry.version;
    let state: BrowserState;
    try {
      state = await run();
    } catch (e) {
      state = {
        tabId,
        url: "",
        title: "",
        canGoBack: false,
        canGoForward: false,
        ...entry.page.state,
        blocked: null,
        dialog: null,
        isLoading: false,
        error: String(e),
      };
    }
    // It may have made the page after the tab was closed.
    if (entry.isClosed) await api.browserClose(tabId).catch(report(tabId));
    else if (entry.version === version) setState(entry, state);
  });
}

/** Loads the address a tab was left on, unless it already has its page. */
export function restoreBrowserPage(tabId: string, url: string) {
  const { page } = entryOf(tabId);
  if (page.state || page.pending) return;
  load(tabId, url, () => api.browserOpen(tabId, url));
}

/** Looks up an agent's page that was there before this window was. */
export function findAgentPage(tabId: string) {
  if (getBrowserPage(tabId).state) return;
  api
    .browserState(tabId)
    .then((state) => {
      if (state && !getBrowserPage(tabId).state) receiveBrowserState(state);
    })
    .catch(report(tabId));
}

/** Where the user asked to go. */
export function goToAddress(tabId: string, url: string) {
  load(tabId, url, () => api.browserNavigate(tabId, url));
}

/** Stops loading, whether or not the page has got as far as starting to. */
export function stopBrowserPage(tabId: string) {
  const entry = entryOf(tabId);
  entry.version++;
  change(entry, { pending: null });
  entry.loads(() => api.browserHistory(tabId, "stop")).catch(report(tabId));
}

/** Opens what was blocked, and its host until the tab closes. */
export function openBlockedOnce(tabId: string, { url, host }: BrowserBlocked) {
  load(tabId, url, async () => {
    await api.browserAllowOnce(tabId, host);
    return api.browserNavigate(tabId, url);
  });
}

const isSameView = (a: BrowserView, b: BrowserView) =>
  a.width === b.width &&
  a.height === b.height &&
  a.scale === b.scale &&
  a.emulated?.device === b.emulated?.device &&
  a.emulated?.scale === b.emulated?.scale &&
  a.emulated?.hasTouch === b.emulated?.hasTouch;

/** The page's size, whenever it changes. */
export function viewBrowserPage(tabId: string, view: BrowserView) {
  if (closed.has(tabId)) return;
  const entry = entryOf(tabId);
  if (entry.view && isSameView(entry.view, view)) return;
  entry.view = view;
  entry
    .places(async () => {
      // Only the last of several, and none for a tab that's gone again.
      if (entry.view !== view) return;
      await api.browserShow(tabId, view);
      entry.setHasView();
      if (!entry.pictures) follow(tabId, entry).catch(report(tabId));
    })
    .catch(report(tabId));
}

/** Gives an agent's page that's on screen another size. */
export function resizeAgentPage(
  tabId: string,
  { device, width, height, scale, hasTouch }: BrowserPageSize,
) {
  const view = entries.get(tabId)?.view;
  if (!view) return;
  const emulated = { device, scale, hasTouch };
  viewBrowserPage(tabId, { ...view, width, height, emulated });
}

/** Gives an agent its page back, if the user has it or is about to. */
export function handBackAgentPage(tabId: string, threadId: string) {
  const agent = getBrowserPage(tabId).state?.agent;
  if (!agent || agent.control === "agent") return;
  api.browserHandBack(threadId).catch(report(tabId));
}

async function follow(tabId: string, entry: Entry) {
  const mine = {};
  entry.pictures = mine;
  let seen = 0;
  while (entry.pictures === mine) {
    const bytes = await api.browserNextFrame(tabId, seen);
    if (entry.pictures !== mine) return;
    if (bytes.byteLength === 0) break;
    const { number, picture } = readPicture(bytes);
    seen = number;
    await entry.draw?.(picture);
  }
  if (entry.pictures === mine) entry.pictures = null;
}

/** Has `draw` draw the page's pictures as they come, until what this returns is
 * called: then its tab is off screen. The page itself runs on. */
export function followBrowserPictures(tabId: string, draw: Draw): () => void {
  if (closed.has(tabId)) return () => {};
  const entry = entryOf(tabId);
  entry.draw = draw;
  return () => {
    if (entry.draw !== draw) return;
    entry.draw = null;
    entry.view = null;
    entry.pictures = null;
    entry
      .places(async () => {
        if (!entry.view && !entry.isClosed) await api.browserHide(tabId);
      })
      .catch(report(tabId));
  };
}

/** What the user did over the page. In batches: the next goes once the one
 * before has arrived, so nothing overtakes. */
export async function sendBrowserInput(tabId: string, event: BrowserInput) {
  const entry = entries.get(tabId);
  if (!entry) return;
  entry.inputs.push(event);
  if (entry.isSending) return;
  entry.isSending = true;
  while (entry.inputs.length > 0) {
    const events = entry.inputs;
    entry.inputs = [];
    await api.browserInput(tabId, events).catch(report(tabId));
  }
  entry.isSending = false;
}

/** Ends a page for good, with the hosts allowed once in its tab. */
export function closeBrowserPage(tabId: string) {
  const entry = entries.get(tabId);
  entries.delete(tabId);
  closed.add(tabId);
  if (entry) entry.isClosed = true;
  api.browserClose(tabId).catch(report(tabId));
}
