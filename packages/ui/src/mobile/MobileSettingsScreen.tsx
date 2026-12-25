import type { DevicePreferences, QuotaSnapshot } from "@ai-leash/core/types";
import {
  COMPOSER_MIN_ROWS,
  DEFAULT_COMPOSER_MAX_ROWS,
  MAX_COMPOSER_MAX_ROWS,
  MAX_NAV_PANEL_AGENTS,
  mainMeter,
  navPanelAgentIds,
  toggleNavPanelAgent,
} from "@ai-leash/core/workspace";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Icon, type IconType } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import {
  BatteryCharging,
  Bell,
  CircleAlert,
  CircleCheck,
  Gauge,
  Laptop,
  MessageCircleQuestionMark,
  Router,
  ShieldAlert,
  Trash2,
  Unplug,
} from "lucide-react";
import { useState } from "react";
import { useUiHost } from "../host";
import { ABOUT_LINKS } from "../settings/links";
import { DevBadge } from "./AppUpdate";
import { connectionLabel, type MobileComputer } from "./computers";
import { MobileScreen } from "./MobileScreen";
import { PhoneFacts } from "./PhoneFacts";
import {
  PhoneDivider,
  PhoneNote,
  PhoneRows,
  PhoneSection,
  RadioRows,
  SwitchRow,
} from "./PhoneRows";
import { PhoneSheet, SheetForm } from "./PhoneSheet";
import { SettingRow } from "./SettingRow";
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

/** The phone's own, whichever computer it shows. */
type PhonePreferences = Pick<
  DevicePreferences,
  | "showNewThreadHints"
  | "composerMaxRows"
  | "showUsageInSidebar"
  | "sidebarUsageAgents"
>;

const LINES = Array.from(
  { length: MAX_COMPOSER_MAX_ROWS - COMPOSER_MIN_ROWS + 1 },
  (_, i) => {
    const lines = COMPOSER_MIN_ROWS + i;
    const isDefault = lines === DEFAULT_COMPOSER_MAX_ROWS;
    return {
      value: String(lines),
      name: `${lines} lines${isDefault ? " (default)" : ""}`,
    };
  },
);

type DemoEvent =
  | "permission"
  | "question"
  | "finished"
  | "failed"
  | "usage_limit"
  | "drop";

const DEMO_EVENTS: { event: DemoEvent; title: string; icon: IconType }[] = [
  { event: "permission", title: "Ask for permission", icon: ShieldAlert },
  {
    event: "question",
    title: "Ask a question",
    icon: MessageCircleQuestionMark,
  },
  { event: "finished", title: "Finish a turn", icon: CircleCheck },
  { event: "failed", title: "Fail a turn", icon: CircleAlert },
  { event: "usage_limit", title: "Reach the usage limit", icon: Gauge },
  { event: "drop", title: "Lose the connection", icon: Unplug },
];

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
  preferences: PhonePreferences;
  onPreferencesChange: (changes: Partial<PhonePreferences>) => void;
  // What the agents of the computer it shows have used of their limits.
  quotas: readonly QuotaSnapshot[];
  // The sheet to pick `composerMaxRows` in.
  areLinesOpen: boolean;
  onLinesOpenChange: (isOpen: boolean) => void;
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
  preferences,
  onPreferencesChange,
  quotas,
  areLinesOpen,
  onLinesOpenChange,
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
  const { openExternal } = useUiHost();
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
    <SettingRow title={title} icon={icon} description={description}>
      {access[key] ? (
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
      )}
    </SettingRow>
  );

  return (
    <MobileScreen
      title="Settings"
      titleEnd={isDevBuild && <DevBadge />}
      onBack={onBack}
      padding={0}
    >
      <VStack gap={2} paddingBlock={2}>
        {isTakeoverLimited && (
          <Banner
            status="warning"
            container="section"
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
        <SwitchRow
          label="Distraction killer"
          description="Off pauses it for every computer, as the button in the notification does."
          value={!isTakeoverPaused}
          onChange={(isOn) => onTakeoverPausedChange(!isOn)}
        />
        <PhoneDivider />
        <PhoneSection title="Computers">
          {computers.map((computer) => {
            const { id, connection, isTakeoverOn } = computer;
            const state = connectionLabel(connection);
            return (
              <VStack key={id} role="group" aria-label={connection.hostName}>
                <SettingRow
                  title={connection.hostName}
                  icon={Laptop}
                  description={
                    id === currentId ? `${state} · Showing its threads` : state
                  }
                >
                  <IconButton
                    variant="ghost"
                    size="lg"
                    label={`Remove ${connection.hostName}`}
                    icon={<Icon icon={Trash2} size="lg" color="secondary" />}
                    onClick={() => setRemoving(computer)}
                  />
                </SettingRow>
                <SwitchRow
                  label="Distraction killer"
                  description={
                    isTakeoverOn && isTakeoverPaused
                      ? "Paused, with every other computer's."
                      : "Its permission requests and questions take over the whole screen until you answer or put them off."
                  }
                  value={isTakeoverOn}
                  onChange={(isOn) => onTakeoverChange(id, isOn)}
                />
              </VStack>
            );
          })}
        </PhoneSection>
        <PhoneDivider />
        <PhoneSection title="Threads on this phone">
          <SwitchRow
            label="Show hints"
            description="A one-line tip under the heading each time a new thread opens."
            value={preferences.showNewThreadHints}
            onChange={(showNewThreadHints) =>
              onPreferencesChange({ showNewThreadHints })
            }
          />
          <PhoneRows
            label="Message box"
            rows={[
              {
                id: "lines",
                label: "Max message box height",
                value: `${preferences.composerMaxRows} lines`,
                hasChevron: true,
              },
            ]}
            onActivate={() => onLinesOpenChange(true)}
          />
          <HomeLimits
            quotas={quotas}
            preferences={preferences}
            onChange={onPreferencesChange}
          />
        </PhoneSection>
        <PhoneDivider />
        <PhoneSection title="What Android allows">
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
        </PhoneSection>
        <PhoneDivider />
        {onDemoEvent && (
          <>
            <PhoneSection title="Demo">
              <PhoneNote>
                {`Each happens ${demoDelaySeconds} seconds after you tap it.`}
              </PhoneNote>
              <PhoneRows
                label="Demo"
                rows={DEMO_EVENTS.map(({ event, title, icon }) => ({
                  id: event,
                  label: title,
                  icon,
                }))}
                onActivate={(id) => onDemoEvent(id as DemoEvent)}
              />
            </PhoneSection>
            <PhoneDivider />
          </>
        )}
        <PhoneSection title="Build">
          <PhoneFacts
            label="Build"
            facts={[
              {
                name: "Version",
                value: (
                  <HStack gap={2} align="center">
                    <Text>{version}</Text>
                    {isLatest && !newerVersion && (
                      <Badge variant="success" label="Latest" />
                    )}
                  </HStack>
                ),
              },
              { name: "Update available", value: newerVersion },
              { name: "Commit", value: commit },
              { name: "App id", value: appId },
            ]}
          />
          {newerVersion && (
            <SheetForm>
              <Button
                variant="primary"
                size="lg"
                width="100%"
                label="Download latest"
                onClick={onDownloadLatest}
              />
            </SheetForm>
          )}
        </PhoneSection>
        <PhoneDivider />
        <PhoneRows
          label="Links"
          rows={ABOUT_LINKS.map(({ title, icon, description, url }) => ({
            id: url,
            label: title,
            description,
            icon,
            hasChevron: true,
          }))}
          onActivate={openExternal}
        />
      </VStack>
      <PhoneSheet
        isOpen={areLinesOpen}
        onClose={() => onLinesOpenChange(false)}
        title="Max message box height"
      >
        <PhoneNote>
          Lines the message box grows to before it scrolls: fewer if the
          keyboard leaves too little room.
        </PhoneNote>
        <RadioRows
          label="Max message box height"
          rows={LINES}
          value={String(preferences.composerMaxRows)}
          onChange={(lines) => {
            onPreferencesChange({ composerMaxRows: Number(lines) });
            onLinesOpenChange(false);
          }}
        />
      </PhoneSheet>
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

// The desktop's two preferences for the foot of its nav panel: whether the
// limits show, and whose.
function HomeLimits({
  quotas,
  preferences: { showUsageInSidebar, sidebarUsageAgents },
  onChange,
}: {
  quotas: readonly QuotaSnapshot[];
  preferences: PhonePreferences;
  onChange: (changes: Partial<PhonePreferences>) => void;
}) {
  const agents = quotas.filter((q) => mainMeter(q) !== null);
  const shown = navPanelAgentIds(agents, sidebarUsageAgents);
  const isFull = shown.length >= MAX_NAV_PANEL_AGENTS;
  // Those of other computers stay picked.
  const elsewhere = (sidebarUsageAgents ?? []).filter(
    (id) => !agents.some((a) => a.agentId === id),
  );
  return (
    <VStack role="group" aria-label="Limits on Home">
      <SwitchRow
        label="Limits on Home"
        description={`How much up to ${MAX_NAV_PANEL_AGENTS} agents have used, over Search and New thread.`}
        value={showUsageInSidebar}
        onChange={(isOn) => onChange({ showUsageInSidebar: isOn })}
      />
      {showUsageInSidebar &&
        agents.map(({ agentId, agentLabel }) => {
          const isShown = shown.includes(agentId);
          const hasNoRoom = isFull && !isShown;
          return (
            <SwitchRow
              key={agentId}
              label={`${agentLabel} limits`}
              description={
                hasNoRoom
                  ? `Home shows ${MAX_NAV_PANEL_AGENTS} at most: turn one off first.`
                  : undefined
              }
              value={isShown}
              isDisabled={hasNoRoom}
              onChange={(isOn) =>
                onChange({
                  sidebarUsageAgents: [
                    ...toggleNavPanelAgent(shown, agentId, isOn),
                    ...elsewhere,
                  ],
                })
              }
            />
          );
        })}
    </VStack>
  );
}
