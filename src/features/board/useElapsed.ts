import { useEffect, useState } from "react";
import { formatDuration } from "../../lib/format";

// How long its chat's turn has been running ("3m 12s"); ticks once a
// second. Also the task details dialog's "Working for".
export function useElapsed(startedAtMs: number): string {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, []);
  return formatDuration(Math.max(0, now - startedAtMs) / 1000);
}
