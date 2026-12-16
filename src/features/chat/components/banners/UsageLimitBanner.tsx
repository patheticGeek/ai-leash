import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/HStack";
import { useEffect, useState } from "react";
import { formatClockTime } from "@/lib/format";
import { taskLabel } from "@/lib/taskLabel";
import type { RateLimit } from "@/lib/tauriApi";

// "Claude Code 5-hour usage limit" for the windows we know, else plain.
function limitName(rateLimit: RateLimit): string {
  const { kind, agent } = rateLimit;
  const window =
    kind === "five_hour"
      ? "5-hour "
      : kind?.startsWith("seven_day") || kind === "weekly"
        ? "weekly "
        : kind === "monthly"
          ? "monthly "
          : kind === "daily"
            ? "daily "
            : "";
  return `${agent ? `${agent} ` : ""}${window}usage limit`;
}

interface UsageLimitBannerProps {
  rateLimit: RateLimit;
  // The chat showing the banner. A limit with `tasks` whose sessionId is
  // this chat is a same-agent task's limit held here: this chat resumes and
  // restarts the tasks, rather than a task resuming itself.
  chatSessionId: string | null;
  onArmAutoResume: () => void;
  onDismiss: () => void;
}

// "Task 3", "Tasks 2 and 3", "Tasks 1, 2 and 3".
function tasksLabel(numbers: number[]): string {
  if (numbers.length === 1) return taskLabel(numbers[0]);
  const head = numbers.slice(0, -1).join(", ");
  return `Tasks ${head} and ${numbers[numbers.length - 1]}`;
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

// An agent's usage limit (5-hour, weekly, a monthly quota…), a warning
// `Banner` in the composer's stack (it needs a decision). `rateLimit.tasks`
// set means it's task chats' limit shown in the project chat ("Task 12 hit
// its…"), and the buttons act on whose limit it is (`sessionId`). Once auto-resume is armed
// it counts down to the reset, ticking every second; before that it only
// re-renders when the reset time passes.
export default function UsageLimitBanner({
  rateLimit,
  chatSessionId,
  onArmAutoResume,
  onDismiss,
}: UsageLimitBannerProps) {
  const armed = rateLimit.armed;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const delay = rateLimit.resetAt - Date.now();
    if (delay <= 0) return;
    if (armed) {
      const timer = setInterval(() => setNow(Date.now()), 1000);
      return () => clearInterval(timer);
    }
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.min(delay, 2 ** 31 - 1),
    );
    return () => clearTimeout(timer);
  }, [rateLimit.resetAt, armed]);
  const alreadyReset = rateLimit.resetAt <= now;
  const resetsAt = formatClockTime(rateLimit.resetAt);
  const name = limitName(rateLimit);
  // Whose turn picks up: this chat's, or the named task's.
  const who = rateLimit.tasks.length > 0 ? tasksLabel(rateLimit.tasks) : null;
  const their = rateLimit.tasks.length > 1 ? "their" : "its";
  const reached =
    who != null ? `${who} hit ${their} ${name}` : `${name} reached`;
  const heldHere = who != null && rateLimit.sessionId === chatSessionId;
  const turn =
    who == null
      ? "This turn picks up"
      : heldHere
        ? `This chat picks up and restarts ${who}`
        : `${who}'s turn picks up`;

  if (armed) {
    return (
      <Banner
        status="warning"
        elevation="low"
        collapsible={false}
        title={
          alreadyReset
            ? `${name} reset · resuming${who != null && !heldHere ? ` ${who}` : ""} now`
            : `${reached} · resuming in ${formatCountdown(rateLimit.resetAt - now)}`
        }
        description={
          alreadyReset
            ? `It reset at ${resetsAt}.`
            : `Resets at ${resetsAt}. ${turn} automatically then.`
        }
        endContent={
          <Button
            variant="ghost"
            size="sm"
            label="Don't resume"
            onClick={onDismiss}
          />
        }
      />
    );
  }
  const resumeWhat =
    who == null
      ? "this turn"
      : heldHere
        ? `this chat (it restarts ${who})`
        : `${who}'s turn`;
  return (
    <Banner
      status="warning"
      elevation="low"
      collapsible={false}
      title={alreadyReset ? `${name} has reset` : reached}
      description={
        alreadyReset
          ? `It reset at ${resetsAt}. Continue ${resumeWhat} now?`
          : `Resets at ${resetsAt}. Resume ${resumeWhat} automatically then?`
      }
      endContent={
        <HStack gap={1}>
          <Button variant="ghost" size="sm" label="No" onClick={onDismiss} />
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
