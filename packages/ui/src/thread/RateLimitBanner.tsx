import type { RateLimit } from "@ai-leash/core/types";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/HStack";
import { useRateLimitText } from "./useRateLimitText";

/** What the user can do about it. */
export interface RateLimitActions {
  onArmAutoResume: () => void;
  /** The limit reset before `resetsAt` (the user had it lifted): resume now. */
  onAlreadyReset: () => void;
  onDismiss: () => void;
  /** One of them is under way. */
  isWorking?: boolean;
}

interface RateLimitBannerProps {
  rateLimit: RateLimit;
  /** Null: it's only told here, with why, if that isn't said nearby. */
  actions: RateLimitActions | null;
  cannotResume?: string;
}

// An agent's usage limit, whichever agent hit it: a warning `Banner` in the
// composer's stack (it needs a decision). The title is generic; the agent's
// own message, which names the limit ("You've hit your 5-hour limit"),
// leads the question. What it says is `useRateLimitText`'s.
export default function RateLimitBanner({
  rateLimit,
  actions,
  cannotResume,
}: RateLimitBannerProps) {
  const {
    title,
    description,
    isReset: alreadyReset,
  } = useRateLimitText(rateLimit, actions !== null);
  const isResuming = rateLimit.isAutoResuming ?? false;

  const shared = {
    size: "sm" as const,
    isDisabled: actions?.isWorking,
  };
  const buttons = actions && (
    <HStack gap={1}>
      <Button
        {...shared}
        variant="ghost"
        label={isResuming ? "Don't resume" : "No"}
        onClick={actions.onDismiss}
      />
      {!alreadyReset && (
        <Button
          {...shared}
          variant="ghost"
          label="Already reset"
          tooltip="The limit was reset early: resume now, here and in other threads waiting on it"
          onClick={actions.onAlreadyReset}
        />
      )}
      {!isResuming && (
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
      description={[description, cannotResume].filter(Boolean).join(" ")}
      endContent={buttons}
    />
  );
}
