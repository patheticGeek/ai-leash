import { createContext, type ErrorInfo, use } from "react";

/**
 * What a ui view needs from the app it runs in that isn't data: the
 * platform's capabilities (docs/plans/ui-package.md, decision 3). One per
 * app, the same for every surface in it; the desktop app builds it from
 * Tauri (`apps/desktop/src/app/uiHost.ts`), the web demo and stories use
 * `createStaticUiHost`. What differs between surfaces of one app (which
 * thread a badge resolves against, where a ui-block reply is sent) isn't
 * here: it stays a scoped context next to the view (see AGENTS.md, "UiHost").
 */
export interface UiHost {
  /** Opens a URL outside the app: the system browser, a new tab. */
  openExternal: (url: string) => void;
  /**
   * A click on a link in rendered text (`Markdown`), given its `href` and
   * the folder relative paths resolve against (`LinkBaseContext`, else
   * `null`). Returns true when the host handled it (a local file opened in
   * the side panel, say), so the view stops the click's default; false
   * leaves the link to open the platform way (`target="_blank"`), which
   * also keeps `#anchor` links working.
   */
  openLink: (href: string, base: string | null) => boolean;
  /** Opens a local file in the app (the side panel's editor), at `line`
   * when given (1-based), to `endLine` for a range. */
  openPath: (path: string, line?: number, endLine?: number) => void;
  /** Puts `text` on the clipboard. */
  copyText: (text: string) => Promise<void>;
  /** A URL the page can load a local file from (an attachment's stored
   * copy): the desktop app's asset protocol, a static URL in the demo. Null
   * where the threads' files are on another computer (the phone): their
   * images are only named. */
  assetUrl: ((path: string) => string) | null;
  /** Reports a crash a view caught (`ErrorBoundary`) to the app's log. */
  reportError: (error: Error, info: ErrorInfo) => void;
  /** The current time in ms since the epoch: the clock every "x ago" /
   * "running for" reads, so the demo can drive it from its scenario. */
  now: () => number;
}

/** The host with no provider: `null`, so `useUiHost` can say so. Kept out
 * of the public entry; `ErrorBoundary` reads it directly, as a class. */
export const UiHostContext = createContext<UiHost | null>(null);

/** The nearest `UiHostProvider`'s host. Throws outside one: a view that
 * silently fell back to the browser's APIs would hide a missing provider
 * until it ran somewhere they don't work. */
export function useUiHost(): UiHost {
  const host = use(UiHostContext);
  if (!host) {
    throw new Error(
      "useUiHost: no UiHostProvider above this view. Wrap the app's root " +
        "in <UiHostProvider host={…}> (stories and tests get " +
        "createStaticUiHost() from .storybook/preview.tsx).",
    );
  }
  return host;
}

/**
 * A host built from the browser's own APIs, for stories, tests and the web
 * demo: `window.open`, `navigator.clipboard`, `Date.now`, `console.error`;
 * links open as ordinary links, `openPath` does nothing and `assetUrl`
 * returns the path as it is. `overrides` replace single ports (a spy in a
 * play test, the demo's scenario clock).
 */
export function createStaticUiHost(overrides: Partial<UiHost> = {}): UiHost {
  return {
    openExternal: (url) => {
      window.open(url, "_blank", "noopener,noreferrer");
    },
    openLink: () => false,
    openPath: () => {},
    copyText: (text) => navigator.clipboard.writeText(text),
    assetUrl: (path) => path,
    reportError: (error, info) => {
      console.error(error, info.componentStack);
    },
    now: () => Date.now(),
    ...overrides,
  };
}
