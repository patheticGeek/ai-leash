import { useSyncExternalStore } from "react";

// Which screen is open lives in the page's history, so Android's back button
// and gesture work as they do in any webview.

type Screen = "settings" | "takeover" | null;

function subscribe(listener: () => void) {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

function read(): Screen {
  const name = window.location.hash.slice(1);
  return name === "settings" || name === "takeover" ? name : null;
}

export const useScreen = (): Screen => useSyncExternalStore(subscribe, read);

export function openSettings() {
  window.location.hash = "settings";
}

export function goBack() {
  window.history.back();
}
