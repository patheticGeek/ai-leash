import {
  type NewThreadSheet,
  THREAD_ACTION_SHEETS,
  type ThreadActionSheet,
  type ThreadSheet,
} from "@ai-leash/ui/mobile";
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
  /** A side thread that was just opened: until something is written in it, the
   * computer doesn't list it. */
  isNew?: boolean;
}

/** The list, with the menu of one of its threads. */
export interface ThreadMenuRef {
  menuOf: string;
  sheet: ThreadActionSheet;
}

/** That of a thread that isn't there yet (`newThreadSettings`). */
export interface NewThreadScreenRef {
  newThread: { sheet: NewThreadSheet | null };
}

const MESSAGE_SHEETS = ["attach", "options", "models"] as const;
const SHEETS = ["tools", ...THREAD_ACTION_SHEETS, ...MESSAGE_SHEETS] as const;
const NEW_THREAD_SHEETS = ["project", "checkout", ...MESSAGE_SHEETS] as const;

const parseSheet = (name: string | null): ThreadSheet | null =>
  SHEETS.find((sheet) => sheet === name) ??
  (/^queued-\d+$/.test(name ?? "") ? (name as `queued-${number}`) : null);

type Screen =
  | (typeof SCREENS)[number]
  | ThreadScreenRef
  | ThreadMenuRef
  | NewThreadScreenRef
  | null;

const isActionSheet = (sheet: string | null): sheet is ThreadActionSheet =>
  THREAD_ACTION_SHEETS.some((s) => s === sheet);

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
    return {
      threadId,
      parentId,
      sheet: parseSheet(params.get("sheet")),
      ...(params.has("new") ? { isNew: true } : {}),
    };
  }
  if (name === "menu") {
    const params = new URLSearchParams(query);
    const menuOf = params.get("id");
    const sheet = params.get("sheet");
    return menuOf && isActionSheet(sheet) ? { menuOf, sheet } : null;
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
  if ("menuOf" in screen) {
    const { menuOf: id, sheet } = screen;
    return `#menu?${new URLSearchParams({ id, sheet })}`;
  }
  const params = new URLSearchParams({ id: screen.threadId });
  if (screen.parentId) params.set("of", screen.parentId);
  if (screen.isNew) params.set("new", "");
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
    | ThreadMenuRef
    | NewThreadScreenRef,
) {
  window.location.hash = write(screen);
}

/** From a sheet, which Back then doesn't return to. */
export function replaceScreen(
  screen: "connect" | ThreadScreenRef | ThreadMenuRef,
) {
  window.history.replaceState(null, "", write(screen));
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

export function goBack() {
  window.history.back();
}

// What's done to a thread takes a while, and the user may be elsewhere by the
// time it is. So these go by what's open then.

/** The thread's own screen, or the list with its menu. */
function screenOf(threadId: string): ThreadScreenRef | ThreadMenuRef | null {
  const screen = parse(window.location.hash);
  if (screen === null || typeof screen !== "object") return null;
  if ("menuOf" in screen) return screen.menuOf === threadId ? screen : null;
  return "threadId" in screen && screen.threadId === threadId ? screen : null;
}

/** Where a step back was asked for, until the page's history has taken it. */
let isLeaving: string | null = null;
for (const event of EVENTS) {
  window.addEventListener(event, () => {
    isLeaving = null;
  });
}

/** Closes the thread's menu, or what it led to. `isGone`: leaves its screen
 * too. */
export function closeThreadActions(threadId: string, { isGone = false } = {}) {
  const screen = screenOf(threadId);
  if (!screen || isLeaving === window.location.hash) return;
  const isItsOwn = "threadId" in screen;
  const steps =
    (isItsOwn && isGone ? 1 : 0) +
    (isActionSheet(screen.sheet) || (isGone && screen.sheet) ? 1 : 0);
  if (steps === 0) return;
  isLeaving = window.location.hash;
  window.history.go(-steps);
}

/** Has another sheet take the menu's place, if that's still open. The computer's
 * models are listed over the thread itself. */
export function showThreadAction(
  threadId: string,
  sheet: ThreadActionSheet | "models",
) {
  const screen = screenOf(threadId);
  if (!screen || !isActionSheet(screen.sheet)) return;
  if (sheet !== "models") replaceScreen({ ...screen, sheet });
  else if ("threadId" in screen) replaceScreen({ ...screen, sheet });
  else openFromThreadActions(threadId, { threadId, parentId: null, sheet });
}

/** Opens a screen from the thread's menu, if that's still open. Back then goes to
 * the thread. */
export function openFromThreadActions(threadId: string, next: ThreadScreenRef) {
  const screen = screenOf(threadId);
  if (!screen || !isActionSheet(screen.sheet)) return;
  replaceScreen(
    "threadId" in screen
      ? { ...screen, sheet: null }
      : { threadId, parentId: null, sheet: null },
  );
  openScreen(next);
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
