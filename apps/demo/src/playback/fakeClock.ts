import type { DemoClock } from "@ai-leash/core/demo";

// A clock tests move by hand.
export function createFakeClock() {
  let now = 0;
  let timers: { at: number; fn: () => void }[] = [];
  const clock: DemoClock = {
    now: () => now,
    schedule(fn, ms) {
      const timer = { at: now + ms, fn };
      timers.push(timer);
      return () => {
        timers = timers.filter((t) => t !== timer);
      };
    },
  };
  // Runs every timer due within `ms`, in order.
  function advance(ms: number) {
    const end = now + ms;
    for (;;) {
      const due = timers
        .filter((t) => t.at <= end)
        .toSorted((a, b) => a.at - b.at)[0];
      if (!due) break;
      timers = timers.filter((t) => t !== due);
      now = Math.max(now, due.at);
      due.fn();
    }
    now = end;
  }
  return { clock, advance, pending: () => timers.length };
}
