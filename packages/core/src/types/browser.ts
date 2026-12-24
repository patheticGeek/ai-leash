// The Browser tab's wire shapes (camelCase, as Rust sends them). Rust decides
// what may load; the frontend only shows what it says.

/** Where the page goes, in CSS pixels of the app's own viewport. */
export interface BrowserBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** An address Rust refused to load. */
export interface BrowserBlocked {
  url: string;
  /** What the user would have to allow, as punycode; empty when nothing they
   * could allow would let it load (another scheme, the app's own address). */
  host: string;
  /** The open page tried it (a link, redirect, form or frame) and stays;
   * false when it's where the user went. */
  isInPage: boolean;
}

/** One Browser tab's page: the reply of the commands that load one, and the
 * payload of `browser://state`. */
export interface BrowserState {
  tabId: string;
  /** The page shown now; "" before anything has loaded. */
  url: string;
  title: string;
  isLoading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  /** Why the page couldn't load, for people. */
  error: string | null;
  blocked: BrowserBlocked | null;
}

export type BrowserHistoryAction = "back" | "forward" | "reload" | "stop";

/** `browser://focus`: the page took the keyboard, from a click or the app. */
export interface BrowserFocus {
  tabId: string;
}

/** `browser://shortcut`: an app shortcut pressed while the page had focus. */
export interface BrowserShortcut {
  tabId: string;
  key: string;
  code: string;
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  meta: boolean;
}
