import { Button } from "@astryxdesign/core/Button";
import type { IconType } from "@astryxdesign/core/Icon";
import { VStack } from "@astryxdesign/core/Stack";
import { Switch } from "@astryxdesign/core/Switch";
import { Text } from "@astryxdesign/core/Text";
import {
  AppWindow,
  BatteryCharging,
  Bell,
  CircleAlert,
  CircleCheck,
  Gauge,
  Laptop,
  LockKeyhole,
  MessageCircleQuestionMark,
  Router,
  ShieldAlert,
  Unplug,
  Zap,
} from "lucide-react";
import { SettingsCard, SettingsRow } from "../settings/SettingsCard";
import { MobileScreen } from "./MobileScreen";
import { connectionLabel, type MobileConnection } from "./threadRows";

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
  connection: MobileConnection;
  isTakeoverOn: boolean;
  onTakeoverChange: (isOn: boolean) => void;
  access: MobileAccess;
  // Opens the system's screen for it.
  onAllow: (key: keyof MobileAccess) => void;
  onDisconnect: () => void;
  onBack: () => void;
  // Only while connected to the demo: has it do something in a few seconds,
  // time enough to lock the phone or open another app.
  onDemoEvent?: (event: DemoEvent) => void;
  demoDelaySeconds?: number;
}

export function MobileSettingsScreen({
  connection,
  isTakeoverOn,
  onTakeoverChange,
  access,
  onAllow,
  onDisconnect,
  onBack,
  onDemoEvent,
  demoDelaySeconds,
}: MobileSettingsScreenProps) {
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
    <MobileScreen title="Settings" onBack={onBack}>
      <VStack gap={5}>
        <SettingsCard title="When an agent needs you">
          <SettingsRow
            title="Distraction killer"
            icon={Zap}
            description="A permission request or a question takes over the whole screen until you answer it or put it off."
            control={
              <Switch
                label="Distraction killer"
                isLabelHidden
                value={isTakeoverOn}
                onChange={(isOn) => onTakeoverChange(isOn)}
              />
            }
          />
          {isTakeoverOn &&
            accessRow(
              "lockScreen",
              "Over the lock screen",
              LockKeyhole,
              "Turns the screen on when the phone is locked.",
            )}
          {isTakeoverOn &&
            accessRow(
              "overOtherApps",
              "Over other apps",
              AppWindow,
              "Without it, you get a notification while you use another app.",
            )}
          {accessRow(
            "notifications",
            "Notifications",
            Bell,
            "When an agent needs you, finishes, fails or reaches its usage limit.",
          )}
        </SettingsCard>
        <SettingsCard title="Connection">
          <SettingsRow
            title={connection.hostName}
            icon={Laptop}
            description={connectionLabel(connection)}
            control={
              <Button
                variant="secondary"
                size="lg"
                label="Disconnect"
                onClick={onDisconnect}
              />
            }
          />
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
      </VStack>
    </MobileScreen>
  );
}
