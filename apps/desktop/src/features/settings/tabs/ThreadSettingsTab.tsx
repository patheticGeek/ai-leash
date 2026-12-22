import {
  SegmentedControl,
  SegmentedControlItem,
} from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { VStack } from "@astryxdesign/core/Stack";
import { Switch } from "@astryxdesign/core/Switch";
import {
  Bell,
  BellRing,
  CircleAlert,
  CircleCheck,
  FolderTree,
  Keyboard,
  Lightbulb,
  ListCollapse,
  MessageCircleQuestion,
  MoveHorizontal,
  MoveVertical,
  ShieldAlert,
  SquareKanban,
  TimerReset,
  Volume2,
} from "lucide-react";
import { formatShortcut } from "@/lib/shortcuts";
import {
  COMPOSER_MIN_ROWS,
  DEFAULT_COMPOSER_MAX_ROWS,
  MAX_COMPOSER_MAX_ROWS,
  usePreference,
  useSetPreferences,
} from "../../../data/preferences";
import type { Preferences } from "../../../lib/tauriApi";
import { CONTROL_WIDTH, SettingsCard, SettingsRow } from "../SettingsCard";

const HEIGHT_OPTIONS = Array.from(
  { length: MAX_COMPOSER_MAX_ROWS - COMPOSER_MIN_ROWS + 1 },
  (_, i) => {
    const n = COMPOSER_MIN_ROWS + i;
    return {
      value: String(n),
      label: `${n} lines${n === DEFAULT_COMPOSER_MAX_ROWS ? " (default)" : ""}`,
    };
  },
);

// Keep in step with `threadWidthStyles` (`features/thread/threadWidth.stylex.ts`).
const TRANSCRIPT_WIDTH_OPTIONS = [
  { value: "sm", label: "SM", px: 800 },
  { value: "md", label: "MD", px: 912 },
  { value: "lg", label: "LG", px: 1024 },
  { value: "xl", label: "XL", px: 1280 },
  { value: "full", label: "Full", px: null },
] satisfies {
  value: Preferences["transcriptWidth"];
  label: string;
  px: number | null;
}[];
const TRANSCRIPT_WIDTH_SIZES = TRANSCRIPT_WIDTH_OPTIONS.filter(
  (o) => o.px != null,
)
  .map((o) => `${o.label} ${o.px} px`)
  .join(", ");

// Same choices as the nav panel's filter menu (`app/NavPanel.tsx`).
const LAYOUT_OPTIONS = [
  { value: "project", label: "Grouped by project" },
  { value: "flat", label: "Flat list" },
];
const TASK_THREAD_OPTIONS = [
  { value: "all", label: "Mixed in" },
  { value: "top", label: "Grouped at the top" },
  { value: "hide", label: "Hidden" },
];
export function ThreadBehaviourCards() {
  const composeMode = usePreference("composeMode");
  const composerMaxRows = usePreference("composerMaxRows");
  const transcriptWidth = usePreference("transcriptWidth");
  const collapseFinishedTurns = usePreference("collapseFinishedTurns");
  const showNewThreadHints = usePreference("showNewThreadHints");
  const setPreferences = useSetPreferences();

  return (
    <>
      <SettingsCard title="Message box">
        <SettingsRow
          title="Compose mode"
          icon={Keyboard}
          description={`${formatShortcut("enter")} adds a new line and ${formatShortcut("mod+enter")} sends. Off: ${formatShortcut("enter")} sends, ${formatShortcut("shift+enter")} adds a line.`}
          control={
            <Switch
              label="Compose mode"
              isLabelHidden
              value={composeMode}
              onChange={(composeMode) => setPreferences({ composeMode })}
            />
          }
        />
        <SettingsRow
          title="Max message box height"
          icon={MoveVertical}
          description="Lines the message box grows to before it scrolls."
          control={
            <Selector
              label="Max message box height"
              isLabelHidden
              size="sm"
              width={CONTROL_WIDTH}
              value={String(composerMaxRows)}
              onChange={(v) =>
                v && setPreferences({ composerMaxRows: Number(v) })
              }
              options={HEIGHT_OPTIONS}
            />
          }
        />
      </SettingsCard>
      <SettingsCard title="Transcript">
        <SettingsRow
          title="Max transcript width"
          icon={MoveHorizontal}
          description={`Maximum width of the centered transcript and message box: ${TRANSCRIPT_WIDTH_SIZES}, or Full (no maximum). Default MD.`}
          control={
            <SegmentedControl
              label="Max transcript width"
              size="sm"
              value={transcriptWidth}
              onChange={(value) => {
                const option = TRANSCRIPT_WIDTH_OPTIONS.find(
                  (item) => item.value === value,
                );
                if (option) setPreferences({ transcriptWidth: option.value });
              }}
            >
              {TRANSCRIPT_WIDTH_OPTIONS.map((o) => (
                <SegmentedControlItem
                  key={o.value}
                  value={o.value}
                  label={o.label}
                />
              ))}
            </SegmentedControl>
          }
        />
        <SettingsRow
          title="Collapse finished turns"
          icon={ListCollapse}
          description="Once the agent finishes, its thinking, tool calls and messages before the final reply fold into one expandable “Worked for” row."
          control={
            <Switch
              label="Collapse finished turns"
              isLabelHidden
              value={collapseFinishedTurns}
              onChange={(collapseFinishedTurns) =>
                setPreferences({ collapseFinishedTurns })
              }
            />
          }
        />
      </SettingsCard>
      <SettingsCard title="New thread">
        <SettingsRow
          title="Show hints"
          icon={Lightbulb}
          description="A one-line tip under the heading each time a new thread opens."
          control={
            <Switch
              label="Show hints"
              isLabelHidden
              value={showNewThreadHints}
              onChange={(showNewThreadHints) =>
                setPreferences({ showNewThreadHints })
              }
            />
          }
        />
      </SettingsCard>
    </>
  );
}

// One switch per notification trigger (`notifications.rs`), off with the
// master switch.
const NOTIFICATION_TRIGGERS = [
  {
    key: "notifyOnComplete",
    title: "When a turn finishes",
    icon: CircleCheck,
    description:
      "The agent stopped and is waiting for you, a task thread is ready for review, or the agent stopped at its iteration limit.",
  },
  {
    key: "notifyOnAsk",
    title: "When the agent asks a question",
    icon: MessageCircleQuestion,
    description: "It needs your answer to carry on.",
  },
  {
    key: "notifyOnPermission",
    title: "When a tool call needs approval",
    icon: ShieldAlert,
    description: "A command, edit or tool waits for you to allow it.",
  },
  {
    key: "notifyOnError",
    title: "When a turn fails or hits a rate limit",
    icon: CircleAlert,
    description: "The turn stopped with an error.",
  },
] as const;

function NotificationsCard() {
  const enabled = usePreference("notificationsEnabled");
  const onComplete = usePreference("notifyOnComplete");
  const onAsk = usePreference("notifyOnAsk");
  const onPermission = usePreference("notifyOnPermission");
  const onError = usePreference("notifyOnError");
  const sound = usePreference("notificationSound");
  const attention = usePreference("notifyAttention");
  const setPreferences = useSetPreferences();
  const triggerValues = {
    notifyOnComplete: onComplete,
    notifyOnAsk: onAsk,
    notifyOnPermission: onPermission,
    notifyOnError: onError,
  };

  return (
    <SettingsCard title="Notifications">
      <SettingsRow
        title="Show notifications"
        icon={Bell}
        description="Desktop notifications for threads you aren't looking at, or when the window is in the background. Clicking one opens its thread."
        control={
          <Switch
            label="Show notifications"
            isLabelHidden
            value={enabled}
            onChange={(notificationsEnabled) =>
              setPreferences({ notificationsEnabled })
            }
          />
        }
      />
      {NOTIFICATION_TRIGGERS.map((trigger) => (
        <SettingsRow
          key={trigger.key}
          title={trigger.title}
          icon={trigger.icon}
          description={trigger.description}
          control={
            <Switch
              label={trigger.title}
              isLabelHidden
              isDisabled={!enabled}
              value={triggerValues[trigger.key]}
              onChange={(value) => setPreferences({ [trigger.key]: value })}
            />
          }
        />
      ))}
      <SettingsRow
        title="Play a sound"
        icon={Volume2}
        description="A system sound, with a different one when a question or approval waits."
        control={
          <Switch
            label="Play a sound"
            isLabelHidden
            isDisabled={!enabled}
            value={sound}
            onChange={(notificationSound) =>
              setPreferences({ notificationSound })
            }
          />
        }
      />
      <SettingsRow
        title="Flash the taskbar icon"
        icon={BellRing}
        description="While a question or approval waits and the window is in the background, the taskbar or dock icon asks for attention until you come back. Works with notifications off."
        control={
          <Switch
            label="Flash the taskbar icon"
            isLabelHidden
            value={attention}
            onChange={(notifyAttention) => setPreferences({ notifyAttention })}
          />
        }
      />
    </SettingsCard>
  );
}

export default function ThreadSettingsTab() {
  const sidebarLayout = usePreference("sidebarLayout");
  const sidebarTaskThreads = usePreference("sidebarTaskThreads");
  const autoResumeOnLimit = usePreference("autoResumeOnLimit");
  const setPreferences = useSetPreferences();

  return (
    <VStack gap={5}>
      <ThreadBehaviourCards />
      <SettingsCard title="Usage limits">
        <SettingsRow
          title="Resume automatically when a limit resets"
          icon={TimerReset}
          description="When a thread hits the agent's usage limit, it picks up on its own once the limit resets. The thread's banner can still cancel it. Off: the banner asks each time."
          control={
            <Switch
              label="Resume automatically when a limit resets"
              isLabelHidden
              value={autoResumeOnLimit}
              onChange={(autoResumeOnLimit) =>
                setPreferences({ autoResumeOnLimit })
              }
            />
          }
        />
      </SettingsCard>
      <SettingsCard title="Nav panel">
        <SettingsRow
          title="Threads"
          icon={FolderTree}
          description="Group threads under their project, or list them all together, most recent first, with each project's board above them."
          control={
            <Selector
              label="Threads"
              isLabelHidden
              size="sm"
              width={CONTROL_WIDTH}
              value={sidebarLayout}
              onChange={(v) =>
                v &&
                setPreferences({
                  sidebarLayout: v as Preferences["sidebarLayout"],
                })
              }
              options={LAYOUT_OPTIONS}
            />
          }
        />
        <SettingsRow
          title="Task threads"
          icon={SquareKanban}
          description="Where threads started for a board task go: mixed in with the rest, first in the list (or in each project), or hidden."
          control={
            <Selector
              label="Task threads"
              isLabelHidden
              size="sm"
              width={CONTROL_WIDTH}
              value={sidebarTaskThreads}
              onChange={(v) =>
                v &&
                setPreferences({
                  sidebarTaskThreads: v as Preferences["sidebarTaskThreads"],
                })
              }
              options={TASK_THREAD_OPTIONS}
            />
          }
        />
      </SettingsCard>
      <NotificationsCard />
    </VStack>
  );
}
