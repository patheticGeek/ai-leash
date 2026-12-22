import { useEffect, useState } from "react";
import { useUiHost } from "../host";

/** The host's clock (`UiHost.now`), re-read every `periodMs` while mounted;
 * null stops it. What a running time or a countdown reads, so the web demo's
 * scenario clock drives it. */
export function useHostClock(periodMs: number | null): number {
  const { now } = useUiHost();
  const [time, setTime] = useState(now);
  useEffect(() => {
    if (periodMs === null) return;
    setTime(now());
    const timer = setInterval(() => setTime(now()), periodMs);
    return () => clearInterval(timer);
  }, [now, periodMs]);
  return time;
}
