import { formatClockTime } from "@ai-leash/core/text";
import type { RateLimitResume } from "@ai-leash/core/types";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/HStack";
import { useEffect, useState } from "react";
import { useUiHost } from "../host";

// The agent's usage limit: its own words for it (they name the limit) and
// when it resets.
export type RateLimit = Pick<RateLimitResume, "message" | "resetAt">;

interface RateLimitBannerProps {
  rateLimit: RateLimit;
  autoResumeArmed: boolean;
  onArmAutoResume: () => void;
  /** The limit reset before `resetAt` (the user had it lifted): resume now. */
  onAlreadyReset: () => void;
  onDismiss: () => void;
}

// "1:42:07" / "4:05" until `ms` runs out.
function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

// An agent's usage limit, whichever agent hit it: a warning `Banner` in the
// composer's stack (it needs a decision). The title is generic; the agent's
// own message, which names the limit ("You've hit your 5-hour limit"),
// leads the question. Once auto-resume is armed it counts down to the
// reset, ticking every second; before that it only re-renders when the
// reset time passes.
export default function RateLimitBanner({
  rateLimit,
  autoResumeArmed,
  onArmAutoResume,
  onAlreadyReset,
  onDismiss,
}: RateLimitBannerProps) {
  const { now: hostNow } = useUiHost();
  const [now, setNow] = useState(hostNow);
  useEffect(() => {
    const delay = rateLimit.resetAt - hostNow();
    if (delay <= 0) return;
    if (autoResumeArmed) {
      const timer = setInterval(() => setNow(hostNow()), 1000);
      return () => clearInterval(timer);
    }
    const timer = setTimeout(
      () => setNow(hostNow()),
      Math.min(delay, 2 ** 31 - 1),
    );
    return () => clearTimeout(timer);
  }, [rateLimit.resetAt, autoResumeArmed, hostNow]);
  const alreadyReset = rateLimit.resetAt <= now;
  const resetsAt = formatClockTime(rateLimit.resetAt);
  const name = "Usage limit";
  const said = rateLimit.message.trim().replace(/[.\s]+$/, "");

  const alreadyResetButton = !alreadyReset && (
    <Button
      variant="ghost"
      size="sm"
      label="Already reset"
      tooltip="The limit was reset early: resume now, here and in other threads waiting on it"
      onClick={onAlreadyReset}
    />
  );

  if (autoResumeArmed) {
    return (
      <Banner
        status="warning"
        collapsible={false}
        title={
          alreadyReset
            ? `${name} reset · resuming now`
            : `${name} reached · resuming in ${formatCountdown(rateLimit.resetAt - now)}`
        }
        description={
          alreadyReset
            ? `It reset at ${resetsAt}.`
            : `Resets at ${resetsAt}. This turn picks up automatically then.`
        }
        endContent={
          <HStack gap={1}>
            <Button
              variant="ghost"
              size="sm"
              label="Don't resume"
              onClick={onDismiss}
            />
            {alreadyResetButton}
          </HStack>
        }
      />
    );
  }
  return (
    <Banner
      status="warning"
      collapsible={false}
      title={alreadyReset ? `${name} has reset` : `${name} reached`}
      description={
        alreadyReset
          ? `It reset at ${resetsAt}. Continue this turn now?`
          : said
            ? `${said}. Resume this turn automatically at ${resetsAt}?`
            : `Resets at ${resetsAt}. Resume this turn automatically then?`
      }
      endContent={
        <HStack gap={1}>
          <Button variant="ghost" size="sm" label="No" onClick={onDismiss} />
          {alreadyResetButton}
          <Button
            variant="primary"
            size="sm"
            label={alreadyReset ? "Yes, continue" : "Yes, resume automatically"}
            onClick={onArmAutoResume}
          />
        </HStack>
      }
    />
  );
}
