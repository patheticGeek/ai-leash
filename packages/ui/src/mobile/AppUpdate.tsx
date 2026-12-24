import type { UpdateNotice } from "@ai-leash/core/releases";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Center } from "@astryxdesign/core/Center";
import { Icon } from "@astryxdesign/core/Icon";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import * as stylex from "@stylexjs/stylex";
import { CircleArrowUp } from "lucide-react";

const styles = stylex.create({
  screen: { minHeight: "100%" },
});

const DAY_MS = 24 * 60 * 60 * 1000;

/** Since the first newer version came out: at least 1. */
function daysBehind({ outSince }: UpdateNotice, now: number): number | null {
  if (outSince === null) return null;
  return Math.max(1, Math.floor((now - outSince) / DAY_MS));
}

const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? "" : "s"}`;

export interface UpdateBannerProps {
  notice: UpdateNotice;
  onUpdate: () => void;
}

/** On the home screen, under its bar, once the app is behind. */
export function UpdateBanner({ notice, onUpdate }: UpdateBannerProps) {
  return (
    <Banner
      status="info"
      container="section"
      title={`${notice.newest.version} is available`}
      endContent={
        <Button
          variant="secondary"
          size="sm"
          label="Update"
          onClick={onUpdate}
        />
      }
    />
  );
}

export interface UpdateReminderDialogProps {
  isOpen: boolean;
  notice: UpdateNotice;
  onUpdate: () => void;
  // Closes it until the app is opened again.
  onLater: () => void;
}

/** When an update has been out for two weeks: once each time the app opens. */
export function UpdateReminderDialog({
  isOpen,
  notice,
  onUpdate,
  onLater,
}: UpdateReminderDialogProps) {
  const days = notice.daysLeft ?? 1;
  return (
    <AlertDialog
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onLater();
      }}
      title="Update AI Leash"
      description={`You're ${plural(notice.behind, "version")} behind on updates. In ${days === 1 ? "a day" : `${days} days`}, this version stops working until it's updated.`}
      cancelLabel="Later"
      actionLabel="Update"
      actionVariant="primary"
      onAction={onUpdate}
    />
  );
}

export interface UpdateRequiredScreenProps {
  notice: UpdateNotice;
  // Milliseconds since the epoch.
  now: number;
  onUpdate: () => void;
  // Without it there's no way past it.
  onClose?: () => void;
  closeLabel?: string;
}

/** In place of the app once an update has been out for three weeks. */
export function UpdateRequiredScreen({
  notice,
  now,
  onUpdate,
  onClose,
  closeLabel = "Close",
}: UpdateRequiredScreenProps) {
  const days = daysBehind(notice, now);
  return (
    <Center role="main" padding={6} xstyle={styles.screen}>
      <VStack gap={6} maxWidth={400} align="center">
        <Icon icon={CircleArrowUp} size="lg" color="secondary" />
        <VStack gap={2} align="center">
          <Text size="lg" justify="center">
            Update AI Leash to keep using it
          </Text>
          <Text color="secondary" justify="center">
            {`You're ${plural(notice.behind, "version")}${days === null ? "" : ` and ${plural(days, "day")}`} behind on updates. Until then, answer your agents on your computer.`}
          </Text>
        </VStack>
        <VStack gap={2} align="stretch" width="100%">
          <Button
            variant="primary"
            size="lg"
            label="Download update"
            onClick={onUpdate}
          />
          {onClose && (
            <Button
              variant="ghost"
              size="lg"
              label={closeLabel}
              onClick={onClose}
            />
          )}
        </VStack>
      </VStack>
    </Center>
  );
}

/** Next to the settings button, so a build from source is never mistaken for
 * a release. */
export function DevBadge() {
  return <Badge variant="orange" label="Dev" />;
}
