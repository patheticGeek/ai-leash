// The Browser tabs' pages, by tab id. A page lives in a browser that Rust runs
// (`crates/core/src/browser`): this keeps what's known about it, passes on what
// the user does to it, and fetches its pictures while its tab is on screen.
// Module-level, so a page outlives its view (a tab, thread or panel switch only
// hides it) until `closeBrowserPage`.

import { createInOrder } from "@ai-leash/core/host";
import type {
  BrowserBlocked,
  BrowserInput,
  BrowserState,
  BrowserTrail,
  BrowserView,
  CheckoutRef,
} from "@ai-leash/core/types";
import type { PagePicture } from "@ai-leash/ui/panels";
import { readPicture } from "./browserPicture";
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
}

type Draw = (picture: PagePicture) => Promise<void>;

interface Entry {
  page: BrowserPage;
  /** Where its HTML file is, if it shows one. */
  checkout?: CheckoutRef;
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

const EMPTY: BrowserPage = { state: null, pending: null, cursor: "default" };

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
      page: EMPTY,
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

/** The tab a thread's agent uses now. */
export function agentsTabId(threadId: string): string | undefined {
  for (const [tabId, { page }] of entries) {
    if (page.state?.agent?.threadId === threadId) return tabId;
  }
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
 * shown yet, is nobody's, unless an agent uses it: that shows in its thread. */
export function receiveBrowserState(state: BrowserState) {
  const { tabId, agent } = state;
  if (closed.has(tabId)) return;
  const entry = agent ? entryOf(tabId) : entries.get(tabId);
  if (!entry) return;
  entry.version++;
  setState(entry, state);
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

/** Opens an HTML file at the page its `trail` is on, unless the tab already has
 * its page. */
export function restoreFilePage(
  tabId: string,
  checkout: CheckoutRef,
  path: string,
  trail?: BrowserTrail,
) {
  const entry = entryOf(tabId);
  entry.checkout = checkout;
  if (entry.page.state || entry.page.pending) return;
  loadFile(tabId, path, trail, false);
}

/** Reads an HTML file again, if its tab has been opened in this run: at the page
 * its `trail` is on, else from the start. An agent that uses it isn't disturbed. */
export function reopenFilePage(
  tabId: string,
  path: string,
  trail?: BrowserTrail,
) {
  const agent = entries.get(tabId)?.page.state?.agent;
  if (agent && agent.control !== "user") return;
  loadFile(tabId, path, trail, true);
}

function loadFile(
  tabId: string,
  path: string,
  trail: BrowserTrail | undefined,
  again: boolean,
) {
  const checkout = entries.get(tabId)?.checkout;
  if (!checkout) return;
  load(tabId, path, () =>
    api.browserOpenFile(tabId, checkout, path, trail, again),
  );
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
  if (entry?.page.state?.agent) for (const listener of listeners) listener();
  api.browserClose(tabId).catch(report(tabId));
}
