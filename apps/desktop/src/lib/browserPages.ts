// The Browser tabs' pages, by tab id. A page is a native webview that Rust
// lays over the window (`src-tauri/src/browser`), so it has no React of its
// own: this keeps what's known about it, and brings the real one in line with
// where the tab's view wants it. Module-level, so a page outlives its view (a
// tab, thread or panel switch only hides it) until `closeBrowserPage`.
//
// Each page's commands go out one at a time, each step worked out from what's
// wanted by then: however views mount, unmount and measure in between (React's
// StrictMode, a tab switched twice in a moment), it ends up as last asked for.

import type {
  BrowserBlocked,
  BrowserBounds,
  BrowserState,
} from "@ai-leash/core/types";
import { loadPicture, type Picture, painted } from "./browserPicture";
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
  /** Stands in for the page while it's hidden under a menu or dialog. */
  picture: string | null;
}

export interface Placement {
  /** Its tab is on screen. */
  isShown: boolean;
  /** Something of the app's is drawn over it. */
  isCovered: boolean;
  bounds: BrowserBounds | null;
}

interface Entry {
  page: BrowserPage;
  wanted: Placement;
  /** What Rust was last told; null: nothing yet. */
  sent: { isVisible: boolean | null; bounds: BrowserBounds | null };
  loads: (() => Promise<unknown>)[];
  /** The page gets the keyboard once it's there. */
  wantsFocus: boolean;
  release: (() => void) | null;
  isBusy: boolean;
  isClosed: boolean;
  /** Goes up with every load and every state that comes in, so a load's reply
   * that has been overtaken isn't taken for news. */
  version: number;
}

const EMPTY: BrowserPage = { state: null, pending: null, picture: null };

// A page too busy to be drawn mustn't hold up the menu over it.
const PICTURE_TIMEOUT_MS = 300;

const entries = new Map<string, Entry>();
// Tab ids are never used twice. A closed tab's view may measure once more
// before it goes, which mustn't start its page over.
const closed = new Set<string>();
const listeners = new Set<() => void>();

function entryOf(tabId: string): Entry {
  let entry = entries.get(tabId);
  if (!entry) {
    entry = {
      page: EMPTY,
      wanted: { isShown: false, isCovered: false, bounds: null },
      sent: { isVisible: null, bounds: null },
      loads: [],
      wantsFocus: false,
      release: null,
      isBusy: false,
      isClosed: false,
      version: 0,
    };
    entries.set(tabId, entry);
  }
  return entry;
}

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

function setState(tabId: string, entry: Entry, state: BrowserState) {
  const pending = settle(entry.page.pending, state);
  change(entry, { state, pending });
  if (!hasPage(entry.page)) entry.wantsFocus = false;
  void pump(tabId, entry);
}

/** `browser://state`. */
export function receiveBrowserState(state: BrowserState) {
  // One that's closed, or that no view has shown yet, is nobody's news.
  const entry = entries.get(state.tabId);
  if (!entry) return;
  entry.version++;
  setState(state.tabId, entry, state);
}

function load(
  tabId: string,
  url: string,
  run: (entry: Entry) => Promise<BrowserState>,
) {
  const entry = entryOf(tabId);
  const { state } = entry.page;
  const from = state?.url ?? "";
  // Going to the page that's shown may be over without a word from Rust (a
  // `#part` of it), so there's nothing to wait for.
  const isShown = url === from && hasPage({ ...entry.page, pending: null });
  change(entry, {
    pending: isShown ? null : { url, from, hasStarted: false },
  });
  entry.loads.push(async () => {
    const version = ++entry.version;
    let state: BrowserState;
    try {
      state = await run(entry);
    } catch (e) {
      state = {
        tabId,
        url: "",
        title: "",
        canGoBack: false,
        canGoForward: false,
        ...entry.page.state,
        blocked: null,
        isLoading: false,
        error: String(e),
      };
    }
    if (entry.version === version) setState(tabId, entry, state);
  });
  void pump(tabId, entry);
}

/** Loads the address a tab was left on, unless it already has its page. */
export function restoreBrowserPage(tabId: string, url: string) {
  const { page } = entryOf(tabId);
  if (page.state || page.pending) return;
  load(tabId, url, (entry) => {
    const bounds = entry.wanted.bounds ?? { x: 0, y: 0, width: 0, height: 0 };
    entry.sent = { isVisible: true, bounds };
    return api.browserOpen(tabId, url, bounds);
  });
}

/** Where the user asked to go: they get the page's keyboard with it. */
export function goToAddress(tabId: string, url: string) {
  entryOf(tabId).wantsFocus = true;
  load(tabId, url, () => api.browserNavigate(tabId, url));
}

/** Stops loading, whether or not the page has got as far as starting to. */
export function stopBrowserPage(tabId: string) {
  const entry = entryOf(tabId);
  entry.version++;
  change(entry, { pending: null });
  entry.loads.push(() => api.browserHistory(tabId, "stop"));
  void pump(tabId, entry);
}

/** Opens what was blocked, and its host until the tab closes. */
export function openBlockedOnce(tabId: string, { url, host }: BrowserBlocked) {
  entryOf(tabId).wantsFocus = true;
  load(tabId, url, async () => {
    await api.browserAllowOnce(tabId, host);
    return api.browserNavigate(tabId, url);
  });
}

/** Where the page goes and whether it shows, from the view, every frame. */
export function placeBrowserPage(tabId: string, placement: Placement) {
  if (closed.has(tabId)) return;
  const entry = entryOf(tabId);
  const { isShown, isCovered, bounds } = entry.wanted;
  if (
    isShown === placement.isShown &&
    isCovered === placement.isCovered &&
    isSame(bounds, placement.bounds)
  ) {
    return;
  }
  entry.wanted = placement;
  if (!placement.isShown) entry.wantsFocus = false;
  void pump(tabId, entry);
}

/** Its tab went off screen: the page is hidden and stays as it is. */
export function hideBrowserPage(tabId: string) {
  const entry = entries.get(tabId);
  if (entry) placeBrowserPage(tabId, { ...entry.wanted, isShown: false });
}

/** Hands the page the keyboard, if it's there to take it. Not while something
 * covers it: focus may go elsewhere before that's gone, and the view asks
 * again then. */
export function focusBrowserPage(tabId: string) {
  const entry = entries.get(tabId);
  if (!entry || entry.wanted.isCovered) return;
  entry.wantsFocus = true;
  void pump(tabId, entry);
}

/** Ends a page for good, with the hosts allowed once in its tab. */
export function closeBrowserPage(tabId: string) {
  const entry = entries.get(tabId);
  entries.delete(tabId);
  closed.add(tabId);
  const close = () => api.browserClose(tabId).catch(() => {});
  void close();
  if (!entry) return;
  entry.isClosed = true;
  entry.release?.();
  // A load on its way may still make the webview.
  if (entry.isBusy) entry.loads = [close];
}

function isSame(a: BrowserBounds | null, b: BrowserBounds | null): boolean {
  if (!a || !b) return a === b;
  return (
    a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
  );
}

function setPicture(entry: Entry, picture: Picture | null) {
  entry.release?.();
  entry.release = picture?.release ?? null;
  change(entry, { picture: picture?.url ?? null });
}

const isUnderSomething = ({ wanted, page }: Entry) =>
  wanted.isShown && wanted.isCovered && hasPage(page);

async function takePicture(tabId: string): Promise<Picture | null> {
  const picture = api.browserSnapshot(tabId).then(loadPicture);
  const late = new Promise<null>((resolve) =>
    setTimeout(resolve, PICTURE_TIMEOUT_MS, null),
  );
  try {
    const first = await Promise.race([picture, late]);
    if (!first) picture.then((p) => p.release()).catch(() => {});
    return first;
  } catch {
    return null;
  }
}

// Something is over the page: its picture first, then the page goes. If that
// something went meanwhile, the next step leaves the page where it is.
async function cover(tabId: string, entry: Entry) {
  const picture = await takePicture(tabId);
  if (entry.isClosed || !isUnderSomething(entry)) {
    picture?.release();
    return;
  }
  if (picture) {
    setPicture(entry, picture);
    await painted();
    if (entry.isClosed || !isUnderSomething(entry)) return;
  }
  entry.sent.isVisible = false;
  await api.browserSetVisible(tabId, false);
}

// The next thing that differs from what's wanted; null when nothing does. What
// was sent is noted first, so a command that fails isn't sent again forever.
function nextStep(
  tabId: string,
  entry: Entry,
): (() => Promise<unknown>) | null {
  const { wanted, sent, page } = entry;
  const { bounds } = wanted;
  if (entry.isClosed) return entry.loads.shift() ?? null;
  if (wanted.isShown && bounds && !isSame(bounds, sent.bounds)) {
    sent.bounds = bounds;
    return () => api.browserSetBounds(tabId, bounds);
  }
  const nextLoad = entry.loads.shift();
  if (nextLoad) return nextLoad;
  const isVisible =
    wanted.isShown && !wanted.isCovered && bounds !== null && hasPage(page);
  if (isVisible !== sent.isVisible) {
    if (sent.isVisible && isUnderSomething(entry)) {
      return () => cover(tabId, entry);
    }
    sent.isVisible = isVisible;
    return () => api.browserSetVisible(tabId, isVisible);
  }
  if (page.picture !== null && !isUnderSomething(entry)) {
    return async () => {
      // The page is back over it by then.
      if (isVisible) await painted();
      if (!entry.isClosed) setPicture(entry, null);
    };
  }
  if (entry.wantsFocus && isVisible) {
    entry.wantsFocus = false;
    return () => api.browserFocus(tabId);
  }
  return null;
}

async function pump(tabId: string, entry: Entry) {
  if (entry.isBusy) return;
  entry.isBusy = true;
  // What's asked for in one go is taken as one.
  await Promise.resolve();
  for (;;) {
    const step = nextStep(tabId, entry);
    if (!step) break;
    try {
      await step();
    } catch (e) {
      console.error(`Browser tab ${tabId}:`, e);
    }
  }
  entry.isBusy = false;
}

// A reload of the app's own page (the dev server's) would leave them behind,
// over whatever it shows next.
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    for (const [tabId, { sent }] of entries) {
      if (sent.isVisible) void api.browserSetVisible(tabId, false);
    }
  });
}
