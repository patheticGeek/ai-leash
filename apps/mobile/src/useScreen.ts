import { useSyncExternalStore } from "react";

// Which screen is open lives in the page's history, so Android's back button
// and gesture work as they do in any webview.

const SCREENS = ["settings", "computers", "connect", "takeover"] as const;
type Screen = (typeof SCREENS)[number] | null;

// Going back to an entry `replaceScreen` made can fire only `popstate`.
const EVENTS = ["hashchange", "popstate"];

function subscribe(listener: () => void) {
  for (const event of EVENTS) window.addEventListener(event, listener);
  return () => {
    for (const event of EVENTS) window.removeEventListener(event, listener);
  };
}

function read(): Screen {
  const name = window.location.hash.slice(1);
  return SCREENS.find((screen) => screen === name) ?? null;
}

export const useScreen = (): Screen => useSyncExternalStore(subscribe, read);

export function openScreen(screen: "settings" | "computers") {
  window.location.hash = screen;
}

/** From the Computers sheet, which Back then doesn't return to. */
export function replaceScreen(screen: "connect") {
  window.history.replaceState(null, "", `#${screen}`);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

export function goBack() {
  window.history.back();
}
