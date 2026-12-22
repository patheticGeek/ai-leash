import { formatDuration } from "@ai-leash/core/text";
import { useSyncExternalStore } from "react";
import { useUiHost } from "../host";

// One timer for every running card, started by the first and stopped by the
// last, so they all count together.
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;

function subscribe(listener: () => void) {
  listeners.add(listener);
  timer ??= setInterval(() => {
    for (const notify of listeners) notify();
  }, 1000);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    clearInterval(timer);
    timer = undefined;
  };
}

// How long a turn that started at `startedAtMs` has been running
// ("3m 12s"), on the host's clock.
export function useElapsed(startedAtMs: number): string {
  const { now } = useUiHost();
  const seconds = useSyncExternalStore(subscribe, () =>
    Math.max(0, Math.floor((now() - startedAtMs) / 1000)),
  );
  return formatDuration(seconds);
}
