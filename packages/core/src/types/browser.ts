// The Browser tab's wire shapes (camelCase, as Rust sends and takes them:
// `crates/core/src/browser`). Rust decides what may load; the frontend only
// shows what it says.

/** The browser that pages open in. */
export interface BrowserProgram {
  /** For people: "Brave". */
  name: string;
  path: string;
}

/** A phone, tablet or other screen a page can be shown as on. */
export interface BrowserDevice {
  name: string;
  /** Upright, in CSS pixels. */
  width: number;
  height: number;
  /** Its pixels per CSS pixel. */
  scale: number;
  kind: "phone" | "tablet" | "smart-display" | "notebook";
  isMobile: boolean;
  hasTouch: boolean;
  /** One of those that are offered first. */
  isCommon: boolean;
}

/** A size the user gave a page, instead of its tab's. */
export interface BrowserPageSize {
  /** The device's name; null for a size of the user's own. */
  device: string | null;
  width: number;
  height: number;
  /** The pixels per CSS pixel that the page is told. */
  scale: number;
  hasTouch: boolean;
  /** How big it's drawn in the tab; null: so that it fits. The page isn't told. */
  zoom: number | null;
}

/** The page's size in CSS pixels: its tab's box, or the one it was given. */
export interface BrowserView {
  width: number;
  height: number;
  /** The device it's made to be on; absent when it's as big as its tab. */
  emulated?: Pick<BrowserPageSize, "device" | "scale" | "hasTouch">;
  /** The screen's pixels per CSS pixel. */
  scale: number;
  /** The whole screen, in CSS pixels. */
  screen: { width: number; height: number };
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

/** A page's `alert`, `confirm` or `prompt`, or its wish not to be left. The
 * page waits for the answer. */
export interface BrowserDialog {
  kind: "alert" | "confirm" | "prompt" | "beforeunload";
  message: string;
  /** What a `prompt` suggests. */
  defaultText: string;
}

/** The pages an HTML file's tab has been to, for its Back and Forward. */
export interface BrowserTrail {
  pages: {
    /** Path, query and hash. */
    url: string;
    /** The file it is, from the project's folder (`/docs/index.html`). */
    path: string;
  }[];
  /** The one shown. */
  at: number;
}

/** One Browser tab's page. */
export interface BrowserState {
  tabId: string;
  /** The page shown now, an HTML file's as a `file:` URL; "" before anything
   * has loaded. */
  url: string;
  title: string;
  isLoading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  /** Why the page couldn't load, for people. */
  error: string | null;
  blocked: BrowserBlocked | null;
  dialog: BrowserDialog | null;
  /** Where an HTML file's tab has been; a website's has none. */
  trail?: BrowserTrail;
  /** While an agent uses the tab. */
  agent?: BrowserAgentState;
}

/** What there is to know of the agent that uses a tab. */
export interface BrowserAgentState {
  /** The agent's thread. */
  threadId: string;
  /** Who has the page. `taking`: the user wants it, and the agent finishes what
   * it had begun. */
  control: "agent" | "taking" | "user";
  /** Something the agent wants of the page waits for the user to hand it back. */
  isWaiting: boolean;
  lastAction?: BrowserAgentAction;
}

export interface BrowserAgentAction {
  /** For people: `Clicked button "Save"`. */
  text: string;
  /** Counts them, so the same one again is another. */
  number: number;
  /** Where on the page, in CSS pixels. */
  at?: [x: number, y: number];
}

export type BrowserHistoryAction = "back" | "forward" | "reload" | "stop";

/** `browser://event`. */
export type BrowserEvent =
  | { type: "state"; state: BrowserState }
  /** An agent opened a tab, to go beside this thread. `path`: the HTML file
   * it's for. */
  | { type: "opened"; tabId: string; threadId: string; path?: string }
  /** The user followed a link in an HTML file's page to something that isn't
   * one: a website, another file, or another app's. */
  | { type: "link"; tabId: string; url: string }
  /** An agent closed one. */
  | { type: "closed"; tabId: string }
  /** An agent gave a tab's page a size. */
  | { type: "sized"; tabId: string; size: Omit<BrowserPageSize, "zoom"> }
  /** The pointer's shape over the page, a CSS keyword. */
  | { type: "cursor"; tabId: string; cursor: string };

/** A Browser tab as the agents are told of it. */
export interface BrowserWindowTab {
  tabId: string;
  /** The thread it's beside. */
  threadId: string;
  url: string;
  title: string;
  /** The HTML file it was opened for. */
  path?: string;
  trail?: BrowserTrail;
  /** It's the one that shows, or would if its thread did. */
  isInFront: boolean;
}

export interface BrowserModifiers {
  alt: boolean;
  ctrl: boolean;
  meta: boolean;
  shift: boolean;
}

/** What the user did over a page's picture, in the DOM's terms. Places are the
 * page's, in CSS pixels. */
export type BrowserInput =
  | {
      type: "mouse";
      action: "move" | "down" | "up";
      x: number;
      y: number;
      /** `MouseEvent.button` and `buttons`. */
      button: number;
      buttons: number;
      /** `MouseEvent.detail`: 2 for a double click. */
      clicks: number;
      modifiers: BrowserModifiers;
    }
  | {
      type: "wheel";
      x: number;
      y: number;
      deltaX: number;
      deltaY: number;
      modifiers: BrowserModifiers;
    }
  | {
      type: "key";
      isDown: boolean;
      key: string;
      code: string;
      keyCode: number;
      location: number;
      isRepeat: boolean;
      isAltGraph: boolean;
      modifiers: BrowserModifiers;
    }
  /** Text that comes whole: pasted, or what an input method settled on. */
  | { type: "text"; text: string }
  /** What an input method shows so far; "" when it gave up. */
  | { type: "composing"; text: string };
