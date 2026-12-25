import { formatClockTime } from "@ai-leash/core/text";
import type { RateLimitResume } from "@ai-leash/core/types";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/HStack";
import { useContext, useEffect, useState } from "react";
import { useUiHost } from "../host";
import { TouchPromptsContext } from "./promptContext";

// The agent's usage limit: its own words for it (they name the limit) and
// when it resets.
export type RateLimit = Pick<RateLimitResume, "message" | "resetAt">;

/** What the user can do about it. */
export interface RateLimitActions {
  onArmAutoResume: () => void;
  /** The limit reset before `resetAt` (the user had it lifted): resume now. */
  onAlreadyReset: () => void;
  onDismiss: () => void;
  /** One of them is under way. */
  isWorking?: boolean;
}

interface RateLimitBannerProps {
  rateLimit: RateLimit;
  autoResumeArmed: boolean;
  /** Null: it's only told here, with why, if that isn't said nearby. */
  actions: RateLimitActions | null;
  cannotResume?: string;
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
// reset time passes. With a finger (`TouchPromptsContext`) the buttons are
// bigger and have a line of their own.
export default function RateLimitBanner({
  rateLimit,
  autoResumeArmed,
  actions,
  cannotResume,
}: RateLimitBannerProps) {
  const isTouch = useContext(TouchPromptsContext);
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

  const isArmed = autoResumeArmed;

  const title = isArmed
    ? alreadyReset
      ? `${name} reset · resuming now`
      : `${name} reached · resuming in ${formatCountdown(rateLimit.resetAt - now)}`
    : alreadyReset
      ? `${name} has reset`
      : `${name} reached`;

  function describe(): string {
    if (alreadyReset) {
      const asks = !isArmed && actions !== null;
      return `It reset at ${resetsAt}.${asks ? " Continue this turn now?" : ""}`;
    }
    if (isArmed) {
      return `Resets at ${resetsAt}. This turn picks up automatically then.`;
    }
    if (!actions) return `${said ? `${said}. ` : ""}Resets at ${resetsAt}.`;
    return said
      ? `${said}. Resume this turn automatically at ${resetsAt}?`
      : `Resets at ${resetsAt}. Resume this turn automatically then?`;
  }

  const shared = {
    size: isTouch ? ("lg" as const) : ("sm" as const),
    isDisabled: actions?.isWorking,
  };
  const buttons = actions && (
    <HStack gap={1} wrap={isTouch ? "wrap" : undefined}>
      <Button
        {...shared}
        variant="ghost"
        label={isArmed ? "Don't resume" : "No"}
        onClick={actions.onDismiss}
      />
      {!alreadyReset && (
        <Button
          {...shared}
          variant="ghost"
          label="Already reset"
          tooltip={
            isTouch
              ? undefined
              : "The limit was reset early: resume now, here and in other threads waiting on it"
          }
          onClick={actions.onAlreadyReset}
        />
      )}
      {!isArmed && (
        <Button
          {...shared}
          variant="primary"
          label={alreadyReset ? "Yes, continue" : "Yes, resume automatically"}
          onClick={actions.onArmAutoResume}
        />
      )}
    </HStack>
  );

  return (
    <Banner
      status="warning"
      collapsible={false}
      title={title}
      description={[describe(), cannotResume].filter(Boolean).join(" ")}
      endContent={isTouch ? undefined : buttons}
    >
      {isTouch ? buttons : undefined}
    </Banner>
  );
}
