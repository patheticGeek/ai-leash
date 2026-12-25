import { Button } from "@astryxdesign/core/Button";
import { Icon, type IconType } from "@astryxdesign/core/Icon";
import {
  BatteryCharging,
  Bell,
  CircleCheck,
  Layers2,
  Router,
} from "lucide-react";
import { useState } from "react";
import type { MobileAccess } from "./MobileSettingsScreen";
import { PhoneSection } from "./PhoneRows";
import { SettingRow } from "./SettingRow";
import { missingForTakeover } from "./takeoverAccess";

const TAKEOVER = "For the distraction killer to take over the screen.";

interface AccessRow {
  title: string;
  icon: IconType;
  description: string;
  isAllowed: boolean;
  onAllow: () => void;
}

const Allowed = ({ label }: { label?: string }) => (
  <Icon icon={CircleCheck} size="lg" color="success" label={label} />
);

// What the app needs of Android. What's allowed only shows when it's asked for.
export function AndroidAccess({
  access,
  onAllow,
  onAllowTakeover,
}: {
  access: MobileAccess;
  onAllow: (key: keyof MobileAccess) => void;
  // It can take two of Android's pages.
  onAllowTakeover: () => void;
}) {
  const [isWhole, setIsWhole] = useState(false);
  const rows: AccessRow[] = [
    {
      title: "Notifications",
      icon: Bell,
      description:
        "When an agent needs you, finishes, fails or reaches its usage limit.",
      isAllowed: access.notifications,
      onAllow: () => onAllow("notifications"),
    },
    {
      title: "Draw over other apps",
      icon: Layers2,
      description:
        access.overOtherApps && !access.lockScreen
          ? `${TAKEOVER} Full-screen notifications are still missing.`
          : TAKEOVER,
      isAllowed: missingForTakeover(access).length === 0,
      onAllow: onAllowTakeover,
    },
    {
      title: "Local network",
      icon: Router,
      description: "To reach a computer on the same Wi-Fi.",
      isAllowed: access.localNetwork,
      onAllow: () => onAllow("localNetwork"),
    },
    {
      title: "While the phone sleeps",
      icon: BatteryCharging,
      description:
        "Without it, Android may pause the connection to save battery.",
      isAllowed: access.background,
      onAllow: () => onAllow("background"),
    },
  ];
  const missing = rows.filter((row) => !row.isAllowed);
  const shown = isWhole ? rows : missing;
  const howMany =
    missing.length > 0 ? `${missing.length} not allowed` : "All allowed";
  return (
    <PhoneSection
      title={`What Android allows · ${howMany}`}
      end={
        <Button
          variant="ghost"
          size="lg"
          label={isWhole ? "Show less" : "Show all"}
          aria-expanded={isWhole}
          onClick={() => setIsWhole(!isWhole)}
        />
      }
    >
      {shown.map(({ title, icon, description, isAllowed, onAllow }) => (
        <SettingRow
          key={title}
          title={title}
          icon={icon}
          description={description}
        >
          {isAllowed ? (
            <Allowed label="Allowed" />
          ) : (
            <Button
              variant="secondary"
              size="lg"
              label={`Allow ${title.toLowerCase()}`}
              onClick={onAllow}
            >
              Allow
            </Button>
          )}
        </SettingRow>
      ))}
    </PhoneSection>
  );
}
