import { Selector } from "@astryxdesign/core/Selector";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Switch } from "@astryxdesign/core/Switch";
import {
  FolderTree,
  Keyboard,
  ListCollapse,
  MoveVertical,
  Sparkles,
  SquareKanban,
} from "lucide-react";
import { formatShortcut } from "@/lib/shortcuts";
import { useBackendModels, useBackends } from "../../../data/backends";
import {
  COMPOSER_MIN_ROWS,
  DEFAULT_COMPOSER_MAX_ROWS,
  MAX_COMPOSER_MAX_ROWS,
  usePreference,
  useSetPreferences,
} from "../../../data/preferences";
import { useAcpAgentCatalog } from "../../../lib/acpCatalogQuery";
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

// Same choices as the sidebar's filter menu (`app/LeftBar.tsx`).
const LAYOUT_OPTIONS = [
  { value: "project", label: "Grouped by project" },
  { value: "flat", label: "Flat list" },
];
const TASK_CHAT_OPTIONS = [
  { value: "all", label: "Mixed in" },
  { value: "top", label: "Grouped at the top" },
  { value: "hide", label: "Hidden" },
];
const DEFAULT_VALUE = "__backend_default__";
const DEFAULT_CONTROL_WIDTH = 128;
const EFFORT_OPTIONS = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
];
const PERMISSION_OPTIONS = [
  { value: "ask", label: "Ask" },
  { value: "bypass", label: "Bypass" },
];

function DefaultSelector({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <Selector
      label={label}
      isLabelHidden
      size="sm"
      width={DEFAULT_CONTROL_WIDTH}
      value={value || DEFAULT_VALUE}
      onChange={(next) => onChange(next === DEFAULT_VALUE ? "" : next)}
      options={[
        { value: DEFAULT_VALUE, label: "Backend default" },
        { type: "divider" as const },
        ...options,
      ]}
    />
  );
}

function ChatDefaultsCard({
  title,
  description,
  model,
  effort,
  permission,
  modelOptions,
  keys,
  onChange,
}: {
  title: string;
  description: string;
  model: string;
  effort: string;
  permission: "ask" | "bypass";
  modelOptions: { value: string; label: string }[];
  keys: {
    model:
      | "sideChatDefaultModel"
      | "projectChatDefaultModel"
      | "subAgentDefaultModel"
      | "taskChatDefaultModel";
    effort:
      | "sideChatDefaultEffort"
      | "projectChatDefaultEffort"
      | "subAgentDefaultEffort"
      | "taskChatDefaultEffort";
    permission:
      | "sideChatDefaultPermission"
      | "projectChatDefaultPermission"
      | "subAgentDefaultPermission"
      | "taskChatDefaultPermission";
  };
  onChange: (patch: Partial<Preferences>) => void;
}) {
  return (
    <SettingsCard title={title}>
      <SettingsRow
        title="Defaults"
        icon={Sparkles}
        description={description}
        control={
          <HStack gap={1}>
            <DefaultSelector
              label={`${title} model`}
              value={model}
              onChange={(value) => onChange({ [keys.model]: value })}
              options={modelOptions}
            />
            <DefaultSelector
              label={`${title} thinking`}
              value={effort}
              onChange={(value) => onChange({ [keys.effort]: value })}
              options={EFFORT_OPTIONS}
            />
            <DefaultSelector
              label={`${title} permission`}
              value={permission}
              onChange={(value) =>
                onChange({
                  [keys.permission]: value as "ask" | "bypass",
                })
              }
              options={PERMISSION_OPTIONS}
            />
          </HStack>
        }
      />
    </SettingsCard>
  );
}

export default function ChatSettingsTab() {
  const composeMode = usePreference("composeMode");
  const composerMaxRows = usePreference("composerMaxRows");
  const collapseFinishedTurns = usePreference("collapseFinishedTurns");
  const sidebarLayout = usePreference("sidebarLayout");
  const sidebarTaskChats = usePreference("sidebarTaskChats");
  const sideChatDefaultModel = usePreference("sideChatDefaultModel");
  const projectChatDefaultModel = usePreference("projectChatDefaultModel");
  const subAgentDefaultModel = usePreference("subAgentDefaultModel");
  const taskChatDefaultModel = usePreference("taskChatDefaultModel");
  const sideChatDefaultEffort = usePreference("sideChatDefaultEffort");
  const projectChatDefaultEffort = usePreference("projectChatDefaultEffort");
  const subAgentDefaultEffort = usePreference("subAgentDefaultEffort");
  const taskChatDefaultEffort = usePreference("taskChatDefaultEffort");
  const sideChatDefaultPermission = usePreference("sideChatDefaultPermission");
  const projectChatDefaultPermission = usePreference(
    "projectChatDefaultPermission",
  );
  const subAgentDefaultPermission = usePreference("subAgentDefaultPermission");
  const taskChatDefaultPermission = usePreference("taskChatDefaultPermission");
  const backends = useBackends();
  const modelsByBackend = useBackendModels();
  const acpCatalog = useAcpAgentCatalog();
  const setPreferences = useSetPreferences();
  const modelOptions = [
    ...new Set([
      ...backends.flatMap((backend) =>
        backend.kind === "acp" ? [] : backend.model ? [backend.model] : [],
      ),
      ...Object.values(modelsByBackend).flatMap((models) =>
        models.map((model) => model.name),
      ),
      ...acpCatalog.flatMap(
        (agent) =>
          agent.modelOptions?.options.map((option) => option.value) ?? [],
      ),
    ]),
  ].map((value) => ({ value, label: value }));

  return (
    <VStack gap={5}>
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
          title="Max chat box height"
          icon={MoveVertical}
          description="Lines the message box grows to before it scrolls."
          control={
            <Selector
              label="Max chat box height"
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
      <ChatDefaultsCard
        title="Side chat"
        description="Defaults for a side chat without explicit choices."
        model={sideChatDefaultModel}
        effort={sideChatDefaultEffort}
        permission={sideChatDefaultPermission}
        modelOptions={modelOptions}
        keys={{
          model: "sideChatDefaultModel",
          effort: "sideChatDefaultEffort",
          permission: "sideChatDefaultPermission",
        }}
        onChange={setPreferences}
      />
      <ChatDefaultsCard
        title="Project chat"
        description="Defaults for a project chat without explicit choices."
        model={projectChatDefaultModel}
        effort={projectChatDefaultEffort}
        permission={projectChatDefaultPermission}
        modelOptions={modelOptions}
        keys={{
          model: "projectChatDefaultModel",
          effort: "projectChatDefaultEffort",
          permission: "projectChatDefaultPermission",
        }}
        onChange={setPreferences}
      />
      <ChatDefaultsCard
        title="Sub-agent"
        description="Defaults for a sub-agent without explicit choices."
        model={subAgentDefaultModel}
        effort={subAgentDefaultEffort}
        permission={subAgentDefaultPermission}
        modelOptions={modelOptions}
        keys={{
          model: "subAgentDefaultModel",
          effort: "subAgentDefaultEffort",
          permission: "subAgentDefaultPermission",
        }}
        onChange={setPreferences}
      />
      <ChatDefaultsCard
        title="Task and normal chat"
        description="Defaults for task and regular chats without explicit choices."
        model={taskChatDefaultModel}
        effort={taskChatDefaultEffort}
        permission={taskChatDefaultPermission}
        modelOptions={modelOptions}
        keys={{
          model: "taskChatDefaultModel",
          effort: "taskChatDefaultEffort",
          permission: "taskChatDefaultPermission",
        }}
        onChange={setPreferences}
      />
      <SettingsCard title="Sidebar">
        <SettingsRow
          title="Chats"
          icon={FolderTree}
          description="Group chats under their project, or list them all together, most recent first, with each project's board above them."
          control={
            <Selector
              label="Chats"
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
          title="Task chats"
          icon={SquareKanban}
          description="Where chats started for a board task go: mixed in with the rest, first in the list (or in each project), or hidden."
          control={
            <Selector
              label="Task chats"
              isLabelHidden
              size="sm"
              width={CONTROL_WIDTH}
              value={sidebarTaskChats}
              onChange={(v) =>
                v &&
                setPreferences({
                  sidebarTaskChats: v as Preferences["sidebarTaskChats"],
                })
              }
              options={TASK_CHAT_OPTIONS}
            />
          }
        />
      </SettingsCard>
    </VStack>
  );
}
