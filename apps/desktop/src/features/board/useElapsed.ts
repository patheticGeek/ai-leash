import { useSecondClock } from "../../hooks/useMinuteClock";
import { formatDuration } from "../../lib/format";

// How long its thread's turn has been running ("3m 12s"); ticks once a
// second, on the clock every running card shares. Also the task details
// dialog's "Working for".
export function useElapsed(startedAtMs: number): string {
  const now = useSecondClock();
  return formatDuration(Math.max(0, now - startedAtMs) / 1000);
}
