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

/** "for 9 days", from when the first newer version came out. */
function outFor({ outSince }: UpdateNotice, now: number): string | null {
  if (outSince === null) return null;
  const days = Math.max(1, Math.floor((now - outSince) / DAY_MS));
  return days === 1 ? "for a day" : `for ${days} days`;
}

const versions = (count: number) =>
  count === 1 ? "1 version" : `${count} versions`;

export interface UpdateBannerProps {
  notice: UpdateNotice;
  // Milliseconds since the epoch.
  now: number;
  onUpdate: () => void;
}

/** On the home screen, under its bar, once the app is behind. */
export function UpdateBanner({ notice, now, onUpdate }: UpdateBannerProps) {
  const time = outFor(notice, now);
  return (
    <Banner
      status="info"
      container="section"
      title={`Update available: ${notice.newest.version}`}
      description={`This app is ${versions(notice.behind)} behind${time ? `, the first out ${time}` : ""}.`}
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
  now: number;
  onUpdate: () => void;
  // Closes it until the app is opened again.
  onLater: () => void;
}

/** When an update has been out for two weeks: once each time the app opens. */
export function UpdateReminderDialog({
  isOpen,
  notice,
  now,
  onUpdate,
  onLater,
}: UpdateReminderDialogProps) {
  const time = outFor(notice, now);
  const days = notice.daysLeft ?? 1;
  return (
    <AlertDialog
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onLater();
      }}
      title="Update AI Leash"
      description={`${notice.newest.version} is out${time ? `, and updates have been ${time}` : ""}. In ${days === 1 ? "a day" : `${days} days`}, this version stops working until it's updated.`}
      cancelLabel="Later"
      actionLabel="Update"
      actionVariant="primary"
      onAction={onUpdate}
    />
  );
}

export interface UpdateRequiredScreenProps {
  // The app's own.
  version: string;
  notice: UpdateNotice;
  onUpdate: () => void;
  // Without it there's no way past it.
  onClose?: () => void;
  closeLabel?: string;
}

/** In place of the app once an update has been out for three weeks. */
export function UpdateRequiredScreen({
  version,
  notice,
  onUpdate,
  onClose,
  closeLabel = "Close",
}: UpdateRequiredScreenProps) {
  return (
    <Center role="main" padding={6} xstyle={styles.screen}>
      <VStack gap={6} maxWidth={400} align="center">
        <Icon icon={CircleArrowUp} size="lg" color="secondary" />
        <VStack gap={2} align="center">
          <Text size="lg" justify="center">
            Update AI Leash to keep using it
          </Text>
          <Text color="secondary" justify="center">
            {`This is ${version}, ${versions(notice.behind)} behind ${notice.newest.version}. Until then, answer your agents on your computer.`}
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
