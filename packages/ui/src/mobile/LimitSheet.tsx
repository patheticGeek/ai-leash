import type { RateLimit } from "@ai-leash/core/types";
import { Button } from "@astryxdesign/core/Button";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import type { RateLimitActions } from "../thread/RateLimitBanner";
import { PhoneSheet, SheetForm } from "./PhoneSheet";

// The usage limit a thread stopped at, and what can be done about it from this
// phone.
export function LimitSheet({
  isOpen,
  onClose,
  title,
  description,
  isReset,
  rateLimit,
  actions,
  cannotResume,
}: {
  isOpen: boolean;
  onClose: () => void;
  // As `useRateLimitText` has them.
  title: string;
  description: string;
  isReset: boolean;
  rateLimit: RateLimit;
  // Null when nothing can be done about it from here, with why.
  actions: RateLimitActions | null;
  cannotResume?: string;
}) {
  const isArmed = rateLimit.isAutoResuming ?? false;
  const run = (work: () => void) => () => {
    work();
    onClose();
  };
  const shared = {
    size: "lg" as const,
    width: "100%",
    isDisabled: actions?.isWorking,
  };
  return (
    <PhoneSheet isOpen={isOpen} onClose={onClose} title={title}>
      <SheetForm>
        <Text>{description}</Text>
        {cannotResume && (
          <Text type="supporting" color="secondary">
            {cannotResume}
          </Text>
        )}
        {actions ? (
          <VStack gap={2}>
            {!isArmed && (
              <Button
                {...shared}
                variant="primary"
                label={isReset ? "Yes, continue" : "Yes, resume automatically"}
                onClick={run(actions.onArmAutoResume)}
              />
            )}
            {!isReset && (
              <Button
                {...shared}
                variant="secondary"
                label="Already reset"
                onClick={run(actions.onAlreadyReset)}
              />
            )}
            <Button
              {...shared}
              variant="ghost"
              label={isArmed ? "Don't resume" : "No"}
              onClick={run(actions.onDismiss)}
            />
          </VStack>
        ) : (
          <Button
            {...shared}
            variant="secondary"
            label="Done"
            onClick={onClose}
          />
        )}
      </SheetForm>
    </PhoneSheet>
  );
}
