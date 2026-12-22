import type { DemoClock } from "@ai-leash/core/demo";

export const browserClock: DemoClock = {
  now: () => performance.now(),
  schedule(fn, ms) {
    const timer = setTimeout(fn, ms);
    return () => clearTimeout(timer);
  },
};
