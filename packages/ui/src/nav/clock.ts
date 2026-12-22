import { useSyncExternalStore } from "react";
import { useUiHost } from "../host";

// The host's wall clock (`UiHost.now`), re-read once per period: one timer
// per clock and period, started by its first subscriber and stopped by its
// last, that ticks on each period boundary, rather than a timer per row,
// each re-rendering on its own schedule.
interface Clock {
  subscribe: (listener: () => void) => () => void;
  read: () => number;
}

function createClock(now: () => number, periodMs: number): Clock {
  const listeners = new Set<() => void>();
  let nowMs = now();
  let timer: ReturnType<typeof setTimeout> | undefined;

  function schedule() {
    timer = setTimeout(
      () => {
        nowMs = now();
        for (const listener of listeners) listener();
        schedule();
      },
      periodMs - (now() % periodMs),
    );
  }

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      if (listeners.size === 1) {
        nowMs = now();
        schedule();
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          clearTimeout(timer);
          timer = undefined;
        }
      };
    },
    read: () => nowMs,
  };
}

// By the host's `now` itself, so a nested provider that refines other ports
// shares its parent's clock.
const clocks = new WeakMap<() => number, Map<number, Clock>>();

function clockFor(now: () => number, periodMs: number): Clock {
  let byPeriod = clocks.get(now);
  if (!byPeriod) {
    byPeriod = new Map();
    clocks.set(now, byPeriod);
  }
  let clock = byPeriod.get(periodMs);
  if (!clock) {
    clock = createClock(now, periodMs);
    byPeriod.set(periodMs, clock);
  }
  return clock;
}

function useClock(periodMs: number): number {
  const clock = clockFor(useUiHost().now, periodMs);
  return useSyncExternalStore(clock.subscribe, clock.read);
}

// The time in ms, updated once a minute: for reply ages, which are shown in
// whole minutes.
export const useMinuteNow = (): number => useClock(60_000);

// The time in ms, updated once a second: for running timers.
export const useSecondNow = (): number => useClock(1000);
