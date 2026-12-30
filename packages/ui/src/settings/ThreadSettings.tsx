import type { Preferences } from "@ai-leash/core/types";
import {
  COMPOSER_MIN_ROWS,
  DEFAULT_COMPOSER_MAX_ROWS,
  MAX_COMPOSER_MAX_ROWS,
} from "@ai-leash/core/workspace";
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
  FolderGit2,
  FolderTree,
  Gauge,
  Keyboard,
  Lightbulb,
  ListCollapse,
  MessageCircleQuestionMark,
  MoveHorizontal,
  MoveVertical,
  SquareKanban,
  TimerReset,
  Volume2,
} from "lucide-react";
import {
  isPickedWorktrees,
  PICKED_WORKTREE_DESCRIPTION,
  PICKED_WORKTREE_OPTIONS,
  PICKED_WORKTREE_TITLE,
} from "../board/worktreeText";
import { useCharacterCopy } from "../primitives/characterTheme";
import type { PreferencesProps } from "./preferencesProps";
import { CONTROL_WIDTH, SettingsCard, SettingsRow } from "./SettingsCard";
import type { ComposeKeys } from "./settingsCatalog";

// The phone's settings say the same of it.
export const AUTO_RESUME_DESCRIPTION =
  "When a thread hits the agent's usage limit, it picks up on its own once the limit resets. The thread's banner can still cancel it. Off: the banner asks each time.";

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

// Keep in step with `transcriptWidthStyles` (`@ai-leash/ui/thread`).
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

// Same choices as the nav panel's filter menu (@ai-leash/ui's `NavFilterMenu`).
const LAYOUT_OPTIONS = [
  { value: "project", label: "Grouped by project" },
  { value: "flat", label: "Flat list" },
];
const TASK_THREAD_OPTIONS = [
  { value: "all", label: "Mixed in" },
  { value: "top", label: "Grouped at the top" },
  { value: "hide", label: "Hidden" },
];

export type ThreadBehaviourPreferences =
  | "composeMode"
  | "composerMaxRows"
  | "transcriptWidth"
  | "collapseFinishedTurns"
  | "showNewThreadHints";

/** How the message box, the transcript and a new thread behave: on Settings >
 * Thread, and beside the agent defaults in the first-run setup. */
export function ThreadBehaviourCards({
  values,
  onChange,
  keys,
}: PreferencesProps<ThreadBehaviourPreferences> & { keys: ComposeKeys }) {
  const copy = useCharacterCopy();
  return (
    <>
      <SettingsCard title="Message box">
        <SettingsRow
          title="Compose mode"
          icon={Keyboard}
          description={`${keys.enter} adds a new line and ${keys.send} sends. Off: ${keys.enter} sends, ${keys.newLine} adds a line.`}
          control={
            <Switch
              label="Compose mode"
              isLabelHidden
              value={values.composeMode}
              onChange={(composeMode) => onChange({ composeMode })}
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
              value={String(values.composerMaxRows)}
              onChange={(v) => v && onChange({ composerMaxRows: Number(v) })}
              options={HEIGHT_OPTIONS}
            />
          }
        />
      </SettingsCard>
      <SettingsCard title="Transcript">
        <SettingsRow
          title="Max transcript width"
          icon={MoveHorizontal}
          description={`Maximum width of the centered transcript, message box and Markdown file previews: ${TRANSCRIPT_WIDTH_SIZES}, or Full (no maximum). Default MD.`}
          control={
            <SegmentedControl
              label="Max transcript width"
              size="sm"
              value={values.transcriptWidth}
              onChange={(value) => {
                const option = TRANSCRIPT_WIDTH_OPTIONS.find(
                  (item) => item.value === value,
                );
                if (option) onChange({ transcriptWidth: option.value });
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
          title="Collapse the agent's steps"
          icon={ListCollapse}
          description={`While the agent works, only its latest message and what it’s running now stay on show; earlier steps fold into one expandable row. Once it finishes, everything before the final reply folds into “${copy.workedFor}”.`}
          control={
            <Switch
              label="Collapse the agent's steps"
              isLabelHidden
              value={values.collapseFinishedTurns}
              onChange={(collapseFinishedTurns) =>
                onChange({ collapseFinishedTurns })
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
              value={values.showNewThreadHints}
              onChange={(showNewThreadHints) =>
                onChange({ showNewThreadHints })
              }
            />
          }
        />
      </SettingsCard>
    </>
  );
}

// The same four as Send to phones (`ConnectivitySettings.tsx`), off with the
// master switch.
const NOTIFICATION_TRIGGERS = [
  {
    key: "notifyOnComplete",
    title: "Thread finished",
    icon: CircleCheck,
    description:
      "An agent finished its turn, or a task thread is ready for review.",
  },
  {
    key: "notifyOnFailed",
    title: "Thread failed",
    icon: CircleAlert,
    description: "A turn ended in an error, with a line of what went wrong.",
  },
  {
    key: "notifyOnUsageLimit",
    title: "Usage limit reached",
    icon: Gauge,
    description: "A thread ran into its agent's limit, and when that resets.",
  },
  {
    key: "notifyOnPrompts",
    title: "Questions and permission requests",
    icon: MessageCircleQuestionMark,
    description: "An agent waits for your answer or approval to carry on.",
  },
] as const;

type NotificationPreferences =
  | (typeof NOTIFICATION_TRIGGERS)[number]["key"]
  | "notificationsEnabled"
  | "notificationSound"
  | "notifyAttention";

function NotificationsCard({
  values,
  onChange,
}: PreferencesProps<NotificationPreferences>) {
  const enabled = values.notificationsEnabled;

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
              onChange({ notificationsEnabled })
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
              value={values[trigger.key]}
              onChange={(value) => onChange({ [trigger.key]: value })}
            />
          }
        />
      ))}
      <SettingsRow
        title="Play a sound"
        icon={Volume2}
        description="The system's notification sound."
        control={
          <Switch
            label="Play a sound"
            isLabelHidden
            isDisabled={!enabled}
            value={values.notificationSound}
            onChange={(notificationSound) => onChange({ notificationSound })}
          />
        }
      />
      <SettingsRow
        title="Flash the taskbar icon"
        icon={BellRing}
        description="While a question or approval waits, the taskbar or dock icon asks for attention until you come back."
        control={
          <Switch
            label="Flash the taskbar icon"
            isLabelHidden
            isDisabled={!enabled}
            value={values.notifyAttention}
            onChange={(notifyAttention) => onChange({ notifyAttention })}
          />
        }
      />
    </SettingsCard>
  );
}

/** Settings > Thread. `keys` are the message box's shortcuts, as the platform
 * writes them. */
export function ThreadSettings({
  values,
  onChange,
  keys,
}: PreferencesProps<
  | ThreadBehaviourPreferences
  | NotificationPreferences
  | "autoResumeOnLimit"
  | "pickedWorktrees"
  | "sidebarLayout"
  | "sidebarTaskThreads"
> & { keys: ComposeKeys }) {
  return (
    <VStack gap={5}>
      <ThreadBehaviourCards values={values} onChange={onChange} keys={keys} />
      <SettingsCard title="Usage limits">
        <SettingsRow
          title="Resume automatically when a limit resets"
          icon={TimerReset}
          description={AUTO_RESUME_DESCRIPTION}
          control={
            <Switch
              label="Resume automatically when a limit resets"
              isLabelHidden
              value={values.autoResumeOnLimit ?? false}
              onChange={(autoResumeOnLimit) => onChange({ autoResumeOnLimit })}
            />
          }
        />
      </SettingsCard>
      <SettingsCard title="When a thread is done">
        <SettingsRow
          title={PICKED_WORKTREE_TITLE}
          icon={FolderGit2}
          description={PICKED_WORKTREE_DESCRIPTION}
          control={
            <Selector
              label={PICKED_WORKTREE_TITLE}
              isLabelHidden
              size="sm"
              width={CONTROL_WIDTH}
              value={values.pickedWorktrees ?? "ask"}
              onChange={(pickedWorktrees) => {
                if (isPickedWorktrees(pickedWorktrees)) {
                  onChange({ pickedWorktrees });
                }
              }}
              options={PICKED_WORKTREE_OPTIONS}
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
              value={values.sidebarLayout}
              onChange={(v) =>
                v &&
                onChange({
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
          description="Where threads that work on a board task go: mixed in with the rest, first in the list (or in each project), or hidden."
          control={
            <Selector
              label="Task threads"
              isLabelHidden
              size="sm"
              width={CONTROL_WIDTH}
              value={values.sidebarTaskThreads}
              onChange={(v) =>
                v &&
                onChange({
                  sidebarTaskThreads: v as Preferences["sidebarTaskThreads"],
                })
              }
              options={TASK_THREAD_OPTIONS}
            />
          }
        />
      </SettingsCard>
      <NotificationsCard values={values} onChange={onChange} />
    </VStack>
  );
}
