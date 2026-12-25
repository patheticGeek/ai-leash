import { formatClockTime } from "@ai-leash/core/text";
import type { RateLimitResume } from "@ai-leash/core/types";
import { useEffect, useState } from "react";
import { useUiHost } from "../host";

// The agent's usage limit: its own words for it (they name the limit) and
// when it resets.
export type RateLimit = Pick<RateLimitResume, "message" | "resetAt">;

// "1:42:07" / "4:05" until `ms` runs out.
function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** What to say of a usage limit. Once auto-resume is armed it counts down to the
 * reset, ticking every second; before that it only changes when the reset time
 * passes. `canAct`: the user is asked about it. */
export function useRateLimitText(
  rateLimit: RateLimit | null,
  isArmed: boolean,
  canAct: boolean,
): { title: string; description: string; isReset: boolean } {
  const { now: hostNow } = useUiHost();
  const [now, setNow] = useState(hostNow);
  const resetAt = rateLimit?.resetAt ?? 0;
  useEffect(() => {
    setNow(hostNow());
    const delay = resetAt - hostNow();
    if (delay <= 0) return;
    if (isArmed) {
      const timer = setInterval(() => setNow(hostNow()), 1000);
      return () => clearInterval(timer);
    }
    const timer = setTimeout(
      () => setNow(hostNow()),
      Math.min(delay, 2 ** 31 - 1),
    );
    return () => clearTimeout(timer);
  }, [resetAt, isArmed, hostNow]);
  const isReset = resetAt <= now;
  const resetsAt = formatClockTime(resetAt);
  const name = "Usage limit";
  const said = (rateLimit?.message ?? "").trim().replace(/[.\s]+$/, "");

  const title = isArmed
    ? isReset
      ? `${name} reset · resuming now`
      : `${name} reached · resuming in ${formatCountdown(resetAt - now)}`
    : isReset
      ? `${name} has reset`
      : `${name} reached`;

  function describe(): string {
    if (isReset) {
      const asks = !isArmed && canAct;
      return `It reset at ${resetsAt}.${asks ? " Continue this turn now?" : ""}`;
    }
    if (isArmed) {
      return `Resets at ${resetsAt}. This turn picks up automatically then.`;
    }
    if (!canAct) return `${said ? `${said}. ` : ""}Resets at ${resetsAt}.`;
    return said
      ? `${said}. Resume this turn automatically at ${resetsAt}?`
      : `Resets at ${resetsAt}. Resume this turn automatically then?`;
  }
  return { title, description: describe(), isReset };
}
