import { useSyncExternalStore } from "react";

// One wall clock for every relative-age label (the sidebar's reply ages):
// a single timer, started by the first subscriber and stopped by the last,
// that ticks on each minute boundary. Ages are shown in whole minutes, so a
// per-second or per-row timer would only re-render for nothing.
const listeners = new Set<() => void>();
let nowMs = Date.now();
let timer: ReturnType<typeof setTimeout> | undefined;

function schedule() {
  timer = setTimeout(
    () => {
      nowMs = Date.now();
      for (const listener of listeners) listener();
      schedule();
    },
    60_000 - (Date.now() % 60_000),
  );
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    nowMs = Date.now();
    schedule();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
}

const getSnapshot = () => nowMs;

// The current time in ms, updated once a minute.
export function useMinuteClock(): number {
  return useSyncExternalStore(subscribe, getSnapshot);
}
