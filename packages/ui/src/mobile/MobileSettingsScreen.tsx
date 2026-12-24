import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import type { IconType } from "@astryxdesign/core/Icon";
import { VStack } from "@astryxdesign/core/Stack";
import { Switch } from "@astryxdesign/core/Switch";
import { Text } from "@astryxdesign/core/Text";
import {
  BatteryCharging,
  Bell,
  CircleAlert,
  CircleCheck,
  Fingerprint,
  Gauge,
  GitCommitHorizontal,
  Laptop,
  Maximize,
  MessageCircleQuestionMark,
  Router,
  ShieldAlert,
  Tag,
  Unplug,
} from "lucide-react";
import { useState } from "react";
import { AboutLinks } from "../settings/AboutSettings";
import { SettingsCard, SettingsRow } from "../settings/SettingsCard";
import { DevBadge } from "./AppUpdate";
import { connectionLabel, type MobileComputer } from "./computers";
import { MobileScreen } from "./MobileScreen";
import { missingForTakeover } from "./takeoverAccess";

// What the phone's system has to allow, each on or off.
export interface MobileAccess {
  notifications: boolean;
  // Reaching a computer on the same network (Android 17 asks).
  localNetwork: boolean;
  // Opening over the lock screen.
  lockScreen: boolean;
  // Opening over another app.
  overOtherApps: boolean;
  // Staying connected while the phone sleeps.
  background: boolean;
}

type DemoEvent =
  | "permission"
  | "question"
  | "finished"
  | "failed"
  | "usage_limit"
  | "drop";

export interface MobileSettingsScreenProps {
  computers: readonly MobileComputer[];
  // The one the Threads screen shows.
  currentId: string;
  // Paused, no computer takes over the screen, whichever may.
  isTakeoverPaused: boolean;
  // Turning it on, here or for one computer, may first have to ask Android
  // (`TakeoverAccessDialog`).
  onTakeoverPausedChange: (isPaused: boolean) => void;
  onTakeoverChange: (id: string, isOn: boolean) => void;
  onRemove: (id: string) => void;
  access: MobileAccess;
  // Opens the system's screen for it.
  onAllow: (key: keyof MobileAccess) => void;
  onBack: () => void;
  // The phone app's own.
  version: string;
  // The commit it was built from.
  commit: string;
  appId: string;
  // A newer one that's out, if any: only then can it be downloaded here.
  newerVersion?: string;
  // Known to be the newest: neither this nor a newer one while it can't tell.
  isLatest?: boolean;
  onDownloadLatest: () => void;
  // Only while connected to the demo: has it do something in a few seconds,
  // time enough to lock the phone or open another app.
  onDemoEvent?: (event: DemoEvent) => void;
  demoDelaySeconds?: number;
  // A build from source: it's never asked to update.
  isDevBuild?: boolean;
}

export function MobileSettingsScreen({
  computers,
  currentId,
  isTakeoverPaused,
  onTakeoverPausedChange,
  onTakeoverChange,
  onRemove,
  access,
  onAllow,
  onBack,
  version,
  commit,
  appId,
  newerVersion,
  onDownloadLatest,
  onDemoEvent,
  demoDelaySeconds,
  isDevBuild = false,
  isLatest = false,
}: MobileSettingsScreenProps) {
  const [removing, setRemoving] = useState<MobileComputer | null>(null);
  // It was on before Android allowed all of it, or Android no longer does.
  const isTakeoverLimited =
    !isTakeoverPaused &&
    computers.some((c) => c.isTakeoverOn) &&
    missingForTakeover(access).length > 0;
  // A row for something the system may or may not allow yet.
  const accessRow = (
    key: keyof MobileAccess,
    title: string,
    icon: IconType,
    description: string,
  ) => (
    <SettingsRow
      key={key}
      title={title}
      icon={icon}
      description={description}
      control={
        access[key] ? (
          <Text type="supporting" color="secondary">
            Allowed
          </Text>
        ) : (
          <Button
            variant="secondary"
            size="lg"
            label={`Allow ${title.toLowerCase()}`}
            onClick={() => onAllow(key)}
          >
            Allow
          </Button>
        )
      }
    />
  );
  const demoRow = (event: DemoEvent, title: string, icon: IconType) => (
    <SettingsRow
      key={event}
      title={title}
      icon={icon}
      description={`${demoDelaySeconds} seconds after you press Play.`}
      control={
        <Button
          variant="secondary"
          size="lg"
          label={`Play: ${title}`}
          onClick={() => onDemoEvent?.(event)}
        >
          Play
        </Button>
      }
    />
  );

  return (
    <MobileScreen
      title="Settings"
      titleEnd={isDevBuild && <DevBadge />}
      onBack={onBack}
    >
      <VStack gap={5}>
        {isTakeoverLimited && (
          <Banner
            status="warning"
            title="Android limits the distraction killer"
            description="It can't take over the screen everywhere."
            endContent={
              <Button
                variant="secondary"
                size="sm"
                label="Allow"
                onClick={() => onTakeoverPausedChange(false)}
              />
            }
          />
        )}
        <SettingsCard>
          <SettingsRow
            title="Distraction killer"
            icon={Maximize}
            description="Off pauses it for every computer, as the button in the notification does."
            control={
              <Switch
                label="Distraction killer"
                isLabelHidden
                value={!isTakeoverPaused}
                onChange={(isOn) => onTakeoverPausedChange(!isOn)}
              />
            }
          />
        </SettingsCard>
        <SettingsCard title="Computers">
          {computers.map((computer) => {
            const { id, connection, isTakeoverOn } = computer;
            const state = connectionLabel(connection);
            return (
              <SettingsRow
                key={id}
                title={connection.hostName}
                icon={Laptop}
                description={
                  id === currentId ? `${state} · Showing its threads` : state
                }
                control={
                  <Button
                    variant="secondary"
                    size="lg"
                    label={`Remove ${connection.hostName}`}
                    onClick={() => setRemoving(computer)}
                  >
                    Remove
                  </Button>
                }
                detail={
                  <Switch
                    label="Distraction killer"
                    description={
                      isTakeoverOn && isTakeoverPaused
                        ? "Paused, with every other computer's."
                        : "Its permission requests and questions take over the whole screen until you answer or put them off."
                    }
                    labelPosition="start"
                    labelSpacing="spread"
                    width="100%"
                    value={isTakeoverOn}
                    onChange={(isOn) => onTakeoverChange(id, isOn)}
                  />
                }
              />
            );
          })}
        </SettingsCard>
        <SettingsCard title="What Android allows">
          {accessRow(
            "notifications",
            "Notifications",
            Bell,
            "When an agent needs you, finishes, fails or reaches its usage limit.",
          )}
          {accessRow(
            "localNetwork",
            "Local network",
            Router,
            "To reach a computer on the same Wi-Fi.",
          )}
          {accessRow(
            "background",
            "While the phone sleeps",
            BatteryCharging,
            "Without it, Android may pause the connection to save battery.",
          )}
        </SettingsCard>
        {onDemoEvent && (
          <SettingsCard title="Demo">
            {demoRow("permission", "Ask for permission", ShieldAlert)}
            {demoRow("question", "Ask a question", MessageCircleQuestionMark)}
            {demoRow("finished", "Finish a turn", CircleCheck)}
            {demoRow("failed", "Fail a turn", CircleAlert)}
            {demoRow("usage_limit", "Reach the usage limit", Gauge)}
            {demoRow("drop", "Lose the connection", Unplug)}
          </SettingsCard>
        )}
        <SettingsCard title="Build">
          <SettingsRow
            title="Version"
            titleAccessory={
              isLatest &&
              !newerVersion && <Badge variant="success" label="Latest" />
            }
            icon={Tag}
            description={
              newerVersion
                ? `${version} · Update available: ${newerVersion}`
                : version
            }
            control={
              newerVersion && (
                <Button
                  variant="primary"
                  size="lg"
                  label="Download latest"
                  onClick={onDownloadLatest}
                />
              )
            }
          />
          <SettingsRow
            title="Commit"
            icon={GitCommitHorizontal}
            control={<Text color="secondary">{commit}</Text>}
          />
          <SettingsRow
            title="App id"
            icon={Fingerprint}
            control={<Text color="secondary">{appId}</Text>}
          />
        </SettingsCard>
        <AboutLinks buttonSize="lg" />
      </VStack>
      <AlertDialog
        isOpen={removing !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setRemoving(null);
        }}
        title={`Remove “${removing?.connection.hostName ?? ""}”?`}
        description="This phone no longer hears from it. You can add it again later."
        actionLabel="Remove"
        onAction={() => {
          if (removing) onRemove(removing.id);
          setRemoving(null);
        }}
      />
    </MobileScreen>
  );
}
