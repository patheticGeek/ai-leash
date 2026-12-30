import {
  DEFAULT_TASK_SORT,
  isTaskSort,
  TASK_SORTS,
} from "@ai-leash/core/board";
import type {
  AgentQuota,
  DevicePreferences,
  SendsToPhones,
} from "@ai-leash/core/types";
import {
  COMPOSER_MIN_ROWS,
  DEFAULT_COMPOSER_MAX_ROWS,
  MAX_COMPOSER_MAX_ROWS,
  MAX_NAV_PANEL_AGENTS,
} from "@ai-leash/core/workspace";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import type { IconType } from "@astryxdesign/core/Icon";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import {
  ArrowDownUp,
  CircleAlert,
  CircleCheck,
  Folder,
  Gauge,
  Lightbulb,
  Menu,
  MessageCircleQuestionMark,
  Send,
  Shield,
  ShieldAlert,
  Unplug,
} from "lucide-react";
import { useUiHost } from "../host";
import { ABOUT_LINKS } from "../settings/links";
import { AndroidAccess } from "./AndroidAccess";
import { DevBadge } from "./AppUpdate";
import { COMPUTER_PAGE_GROUPS, type ComputerPage } from "./computerPages";
import type { MobileComputer } from "./computers";
import { HomeLimits } from "./HomeLimits";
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
import { type OnSheetChange, PhoneSheet, SheetForm } from "./PhoneSheet";
import { PROJECT_OPENS, type ProjectOpens } from "./projectOpens";
import { SettingRow } from "./SettingRow";
import {
  SettingsComputerCard,
  SettingsComputerSheet,
} from "./SettingsComputer";
import type { SettingsSheet } from "./settingsSheets";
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
interface PhonePreferences
  extends Pick<
    DevicePreferences,
    | "showNewThreadHints"
    | "composerMaxRows"
    | "showUsageInSidebar"
    | "boardSort"
  > {
  projectOpens: ProjectOpens;
}

const SORT_ROWS = TASK_SORTS.map(({ value, label }) => ({
  value,
  name: value === DEFAULT_TASK_SORT ? `${label} (default)` : label,
}));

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

const SENDS = [
  ["prompts", "needs you"],
  ["finished", "finished"],
  ["failed", "failed"],
  ["usageLimit", "usage limit"],
] as const;

/** "Needs you, finished, failed, usage limit". */
function sendsLabel(sends: SendsToPhones): string {
  const on = SENDS.filter(([key]) => sends[key]).map(([, name]) => name);
  if (on.length === 0) return "Only how its threads are";
  const all = on.join(", ");
  return `${all[0].toUpperCase()}${all.slice(1)}${on.length === 1 ? " only" : ""}`;
}

export interface MobileSettingsScreenProps {
  computers: readonly MobileComputer[];
  // Of those, the one whose settings show: picking another leaves Home alone.
  computer: MobileComputer;
  onShowComputer: (id: string) => void;
  onAddComputer: () => void;
  onRemove: (id: string) => void;
  // Why the phone can't do everything there, and what to do about it.
  cannotWrite?: string;
  // What it tells its phones. Null while that isn't known.
  sends: SendsToPhones | null;
  // The computer's own settings, as the desktop's Settings has them.
  onOpenPage: (page: ComputerPage) => void;
  // They can't be looked at now: there's no connection to it.
  arePagesDisabled?: boolean;
  // Why its agents can't: its app is too old.
  agentsUnavailable?: string;
  // What its agents have used of their limits, and which of them Home shows
  // (null until some are picked).
  quotas: readonly AgentQuota[];
  limitAgents: string[] | null;
  onLimitAgentsChange: (agentIds: string[]) => void;
  // Paused, no computer takes over the screen, whichever may.
  isTakeoverPaused: boolean;
  // Turning it on, here or for one computer, may first have to ask Android
  // (`TakeoverAccessDialog`).
  onTakeoverPausedChange: (isPaused: boolean) => void;
  onTakeoverChange: (id: string, isOn: boolean) => void;
  preferences: PhonePreferences;
  onPreferencesChange: (changes: Partial<PhonePreferences>) => void;
  sheet: SettingsSheet | null;
  onSheetChange: OnSheetChange<SettingsSheet>;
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
  computer,
  onShowComputer,
  onAddComputer,
  onRemove,
  cannotWrite,
  sends,
  onOpenPage,
  arePagesDisabled = false,
  agentsUnavailable,
  quotas,
  limitAgents,
  onLimitAgentsChange,
  isTakeoverPaused,
  onTakeoverPausedChange,
  onTakeoverChange,
  preferences,
  onPreferencesChange,
  sheet,
  onSheetChange,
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
  const { id, connection, isTakeoverOn } = computer;
  const { hostName } = connection;

  return (
    <MobileScreen
      title="Settings"
      titleEnd={isDevBuild && <DevBadge />}
      onBack={onBack}
      padding={0}
    >
      <VStack gap={2} paddingBlock={2}>
        <PhoneSection title="Computer">
          <SettingsComputerCard
            computer={computer}
            onOpen={() => onSheetChange("computer")}
          />
          {cannotWrite && <PhoneNote>{cannotWrite}</PhoneNote>}
        </PhoneSection>
        <PhoneDivider />
        <AndroidAccess
          access={access}
          onAllow={onAllow}
          onAllowTakeover={() => {
            // Turning it on goes through all that's missing, but would end a
            // pause.
            const [next] = missingForTakeover(access);
            if (!isTakeoverPaused) onTakeoverPausedChange(false);
            else if (next) onAllow(next);
          }}
        />
        <PhoneDivider />
        <VStack role="group" aria-label={`On ${hostName}`}>
          <PhoneSection title={`On ${hostName}`}>
            <SwitchRow
              label="Distraction killer"
              icon={Shield}
              description={
                isTakeoverOn && isTakeoverPaused
                  ? "Paused, with every other computer's."
                  : "Its permission requests and questions take over the whole screen until you answer or put them off."
              }
              value={isTakeoverOn}
              onChange={(isOn) => onTakeoverChange(id, isOn)}
            />
            {sends && (
              <SettingRow
                title="What it sends here"
                icon={Send}
                description={`${sendsLabel(sends)}. Chosen on ${hostName}, in Settings > Connectivity.`}
              />
            )}
          </PhoneSection>
          {preferences.showUsageInSidebar && (
            <HomeLimits
              quotas={quotas}
              chosen={limitAgents}
              onChange={onLimitAgentsChange}
              offlineName={
                connection.phase === "connected" ? undefined : hostName
              }
            />
          )}
          {COMPUTER_PAGE_GROUPS.map((group) => (
            <PhoneSection key={group.label} title={group.label}>
              <PhoneRows
                label={group.label}
                rows={group.panels.map(({ id, label, icon }) => {
                  const why = id === "agents" ? agentsUnavailable : undefined;
                  return {
                    id,
                    label,
                    description: why,
                    icon,
                    hasChevron: true,
                    isDisabled: arePagesDisabled || !!why,
                  };
                })}
                onActivate={(id) => onOpenPage(id as ComputerPage)}
              />
            </PhoneSection>
          ))}
        </VStack>
        <PhoneDivider />
        <VStack role="group" aria-label="On this phone">
          <PhoneSection title="On this phone">
            <SwitchRow
              label="Distraction killer"
              icon={Shield}
              description="Off pauses it for every computer, as the button in the notification does."
              value={!isTakeoverPaused}
              onChange={(isOn) => onTakeoverPausedChange(!isOn)}
            />
            <SwitchRow
              label="Limits on Home"
              icon={Gauge}
              description={`How much up to ${MAX_NAV_PANEL_AGENTS} agents have used, over Search and New thread. Which ones is picked for each computer.`}
              value={preferences.showUsageInSidebar}
              onChange={(showUsageInSidebar) =>
                onPreferencesChange({ showUsageInSidebar })
              }
            />
            <SwitchRow
              label="Show hints"
              icon={Lightbulb}
              description="A one-line tip under the heading each time a new thread opens."
              value={preferences.showNewThreadHints}
              onChange={(showNewThreadHints) =>
                onPreferencesChange({ showNewThreadHints })
              }
            />
            <PhoneRows
              label="Projects and message box"
              rows={[
                {
                  id: "project-opens",
                  label: "Tapping a project opens",
                  icon: Folder,
                  value: PROJECT_OPENS.find(
                    ({ value }) => value === preferences.projectOpens,
                  )?.name,
                  hasChevron: true,
                },
                {
                  id: "board-sort",
                  label: "Default board sort",
                  icon: ArrowDownUp,
                  value: TASK_SORTS.find(
                    ({ value }) => value === preferences.boardSort,
                  )?.label,
                  hasChevron: true,
                },
                {
                  id: "lines",
                  label: "Max message box height",
                  icon: Menu,
                  value: `${preferences.composerMaxRows} lines`,
                  hasChevron: true,
                },
              ]}
              onActivate={(id) => onSheetChange(id as SettingsSheet)}
            />
          </PhoneSection>
        </VStack>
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
      <SettingsComputerSheet
        isOpen={sheet === "computer"}
        onClose={() => onSheetChange(null)}
        computers={computers}
        shownId={id}
        onShow={onShowComputer}
        onRemove={onRemove}
        onAdd={onAddComputer}
      />
      <PhoneSheet
        isOpen={sheet === "lines"}
        onClose={() => onSheetChange(null)}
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
            onSheetChange(null);
          }}
        />
      </PhoneSheet>
      <PhoneSheet
        isOpen={sheet === "project-opens"}
        onClose={() => onSheetChange(null)}
        title="Tapping a project opens"
      >
        <PhoneNote>
          The other one is in the project's menu: hold it on Home.
        </PhoneNote>
        <RadioRows
          label="Tapping a project opens"
          rows={PROJECT_OPENS}
          value={preferences.projectOpens}
          onChange={(next) => {
            const projectOpens = PROJECT_OPENS.find(
              ({ value }) => value === next,
            )?.value;
            if (projectOpens) onPreferencesChange({ projectOpens });
            onSheetChange(null);
          }}
        />
      </PhoneSheet>
      <PhoneSheet
        isOpen={sheet === "board-sort"}
        onClose={() => onSheetChange(null)}
        title="Default board sort"
      >
        <PhoneNote>
          A board you sort another way keeps that. Only in Manual order can you
          hold a card and drag it.
        </PhoneNote>
        <RadioRows
          label="Default board sort"
          rows={SORT_ROWS}
          value={preferences.boardSort}
          onChange={(boardSort) => {
            if (isTaskSort(boardSort)) onPreferencesChange({ boardSort });
            onSheetChange(null);
          }}
        />
      </PhoneSheet>
    </MobileScreen>
  );
}
