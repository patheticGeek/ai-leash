import type { UpdateNotice } from "@ai-leash/core/releases";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Center } from "@astryxdesign/core/Center";
import { Icon } from "@astryxdesign/core/Icon";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import * as stylex from "@stylexjs/stylex";
import { CircleArrowUp, Info } from "lucide-react";
import type { ReactNode } from "react";
import type { MobileConnection } from "./computers";
import { MobileScreen } from "./MobileScreen";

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

export interface VersionNoticeProps {
  connection: MobileConnection;
  // Of this app.
  onUpdate: () => void;
}

/** On the home screen, while its computer's app and this one work together but
 * one of them is newer (`MobileConnection.behind`). A line without a button
 * when it's the computer that's behind: there's nothing to do about it here. */
export function VersionNotice({ connection, onUpdate }: VersionNoticeProps) {
  const { behind, hostName } = connection;
  switch (behind) {
    case "phone":
      return (
        <Banner
          status="info"
          container="section"
          title={`${hostName} has a newer AI Leash`}
          description="Update this app for everything it can do."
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
    case "computer":
      return (
        <HStack
          role="note"
          gap={2}
          align="center"
          paddingInline={4}
          paddingBlock={2}
        >
          <Icon icon={Info} size="sm" color="secondary" />
          <Text type="supporting" color="secondary">
            {`Update AI Leash on ${hostName} for everything this app can do.`}
          </Text>
        </HStack>
      );
    default:
      return null;
  }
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
  // In place of the takeover, which it closes. Elsewhere there's no way past
  // it.
  onClose?: () => void;
}

/** In place of the app once an update has been out for three weeks. */
export function UpdateRequiredScreen({
  notice,
  now,
  onUpdate,
  onClose,
}: UpdateRequiredScreenProps) {
  const days = daysBehind(notice, now);
  return (
    <UpdateBlock
      isScreen
      title="Update AI Leash to keep using it"
      text={`You're ${plural(notice.behind, "version")}${days === null ? "" : ` and ${plural(days, "day")}`} behind on updates. Until then, answer your agents on your computer.`}
    >
      <Button
        variant="primary"
        size="lg"
        width="100%"
        label="Download update"
        onClick={onUpdate}
      />
      {onClose && (
        <Button variant="ghost" size="lg" label="Close" onClick={onClose} />
      )}
    </UpdateBlock>
  );
}

export interface ComputerUpdateBlockProps extends VersionNoticeProps {
  onRetry: () => void;
}

/** In place of a computer's threads while the two apps have no version in
 * common (`MobileConnection.outdated`): which one to update. */
export function ComputerUpdateBlock({
  connection,
  onUpdate,
  onRetry,
}: ComputerUpdateBlockProps) {
  const { hostName, outdated } = connection;
  const isPhone = outdated === "phone";
  return (
    <UpdateBlock
      title={
        isPhone
          ? `Update AI Leash on your phone to connect to ${hostName}`
          : `Update AI Leash on ${hostName}`
      }
      text={
        isPhone
          ? `This version is too old for the one on ${hostName}.`
          : "The version there is too old for this phone. Once it's updated, open this app again to connect."
      }
    >
      {isPhone && (
        <Button
          variant="primary"
          size="lg"
          width="100%"
          label="Download update"
          onClick={onUpdate}
        />
      )}
      <Button
        variant={isPhone ? "ghost" : "secondary"}
        size="lg"
        width="100%"
        label="Try again"
        onClick={onRetry}
      />
    </UpdateBlock>
  );
}

/** The same, for a computer that's only being added. */
export function ComputerUpdateScreen({
  onBack,
  ...block
}: ComputerUpdateBlockProps & { onBack: () => void }) {
  return (
    <MobileScreen title={block.connection.hostName} onBack={onBack} padding={0}>
      <ComputerUpdateBlock {...block} />
    </MobileScreen>
  );
}

// Nothing else can be done here until something is updated.
function UpdateBlock({
  title,
  text,
  isScreen = false,
  children,
}: {
  title: string;
  text: string;
  // It's the whole page, not in a screen's frame.
  isScreen?: boolean;
  // The buttons.
  children: ReactNode;
}) {
  return (
    <Center
      role={isScreen ? "main" : undefined}
      padding={6}
      xstyle={styles.screen}
    >
      <VStack gap={6} maxWidth={400} align="center">
        <Icon icon={CircleArrowUp} size="lg" color="secondary" />
        <VStack gap={2} align="center">
          <Text type="large" justify="center">
            {title}
          </Text>
          <Text color="secondary" justify="center">
            {text}
          </Text>
        </VStack>
        <VStack gap={2} align="stretch" width="100%">
          {children}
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
