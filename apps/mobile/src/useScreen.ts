import type { NewThreadSheet, ThreadSheet } from "@ai-leash/ui/mobile";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";

// Which screen is open lives in the page's history, so Android's back button
// and gesture work as they do in any webview.

const SCREENS = [
  "settings",
  "computers",
  "search",
  "connect",
  "takeover",
] as const;

/** A thread's. `parentId`: the one it belongs to, for a sub-agent's or a side
 * thread, which isn't in the list itself. */
export interface ThreadScreenRef {
  threadId: string;
  parentId: string | null;
  /** What's open over it. */
  sheet: ThreadSheet | null;
}

/** That of a thread that isn't there yet (`newThreadSettings`). */
export interface NewThreadScreenRef {
  newThread: { sheet: NewThreadSheet | null };
}

const MESSAGE_SHEETS = ["attach", "options", "models"] as const;
const SHEETS = ["tools", ...MESSAGE_SHEETS] as const;
const NEW_THREAD_SHEETS = ["project", "checkout", ...MESSAGE_SHEETS] as const;

const parseSheet = (name: string | null): ThreadSheet | null =>
  SHEETS.find((sheet) => sheet === name) ??
  (/^queued-\d+$/.test(name ?? "") ? (name as `queued-${number}`) : null);

type Screen =
  | (typeof SCREENS)[number]
  | ThreadScreenRef
  | NewThreadScreenRef
  | null;

// Going back to an entry `replaceScreen` made can fire only `popstate`.
const EVENTS = ["hashchange", "popstate"];

function subscribe(listener: () => void) {
  for (const event of EVENTS) window.addEventListener(event, listener);
  return () => {
    for (const event of EVENTS) window.removeEventListener(event, listener);
  };
}

function parse(hash: string): Screen {
  const [name, query] = hash.slice(1).split("?");
  if (name === "thread") {
    const params = new URLSearchParams(query);
    const threadId = params.get("id");
    if (!threadId) return null;
    const parentId = params.get("of");
    return { threadId, parentId, sheet: parseSheet(params.get("sheet")) };
  }
  if (name === "new-thread") {
    const asked = new URLSearchParams(query).get("sheet");
    const sheet = NEW_THREAD_SHEETS.find((s) => s === asked) ?? null;
    return { newThread: { sheet } };
  }
  return SCREENS.find((screen) => screen === name) ?? null;
}

function write(screen: NonNullable<Screen>): string {
  if (typeof screen === "string") return `#${screen}`;
  if ("newThread" in screen) {
    const { sheet } = screen.newThread;
    return sheet ? `#new-thread?sheet=${sheet}` : "#new-thread";
  }
  const params = new URLSearchParams({ id: screen.threadId });
  if (screen.parentId) params.set("of", screen.parentId);
  if (screen.sheet) params.set("sheet", screen.sheet);
  return `#thread?${params}`;
}

export function useScreen(): Screen {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  return useMemo(() => parse(hash), [hash]);
}

export function openScreen(
  screen:
    | "settings"
    | "computers"
    | "search"
    | ThreadScreenRef
    | NewThreadScreenRef,
) {
  window.location.hash = write(screen);
}

/** From a sheet, which Back then doesn't return to. */
export function replaceScreen(screen: "connect" | ThreadScreenRef) {
  window.history.replaceState(null, "", write(screen));
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

export function goBack() {
  window.history.back();
}

/** Changes which sheet is open over a screen: another is a step on, none a step
 * back. Keep `open` stable for the result to be. */
export function useSheet<S extends string>(
  sheet: S | null,
  open: (sheet: S) => void,
) {
  // The page's history takes a moment: closing a sheet again meanwhile would
  // leave the screen.
  const isClosing = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: it has closed once `sheet` is another
  useEffect(() => {
    isClosing.current = false;
  }, [sheet]);
  return useCallback(
    (next: S | null) => {
      if (next) return open(next);
      if (!sheet || isClosing.current) return;
      isClosing.current = true;
      goBack();
    },
    [sheet, open],
  );
}
