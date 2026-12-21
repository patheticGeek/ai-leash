import { useSyncExternalStore } from "react";

// One shared wall clock per period: a single timer, started by its first
// subscriber and stopped by its last, that ticks on each period boundary —
// rather than a timer per label, each re-rendering on its own schedule.
function createClock(periodMs: number) {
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
      periodMs - (Date.now() % periodMs),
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
  return () => useSyncExternalStore(subscribe, getSnapshot);
}

// The current time in ms, updated once a minute: for relative-age labels
// (the nav panel's reply ages), shown in whole minutes, so a per-second timer
// would only re-render for nothing.
export const useMinuteClock: () => number = createClock(60_000);

// The current time in ms, updated once a second: for running timers (a
// board card's or a nav panel row's elapsed time), all on the same tick.
export const useSecondClock: () => number = createClock(1000);
