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
import { useState } from "react";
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
import EffortPickerPopover from "../../chat/components/popovers/EffortPickerPopover";
import ModelPickerPopover, {
  type PickerOption,
} from "../../chat/components/popovers/ModelPickerPopover";
import PermissionModePopover, {
  ASK_BYPASS_OPTIONS,
} from "../../chat/components/popovers/PermissionModePopover";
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
// Sentinel for "the backend's own default" — the pickers need a non-empty key.
const DEFAULT_VALUE = "__backend_default__";
// Thinking levels shared by the native backends; ACP agents add their own.
const BASE_EFFORT_OPTIONS = [
  { value: "low", name: "Low" },
  { value: "medium", name: "Medium" },
  { value: "high", name: "High" },
];

function ChatDefaultsCard({
  title,
  description,
  model,
  effort,
  permission,
  modelOptions,
  effortOptions,
  keys,
  onChange,
}: {
  title: string;
  description: string;
  model: string;
  effort: string;
  permission: "ask" | "bypass";
  modelOptions: PickerOption[];
  effortOptions: { value: string; name: string }[];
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
  const [modelOpen, setModelOpen] = useState(false);
  const [permissionOpen, setPermissionOpen] = useState(false);
  const activeModel = modelOptions.find(
    (o) => o.key === (model || DEFAULT_VALUE),
  );
  return (
    <SettingsCard title={title}>
      <SettingsRow
        title="Defaults"
        icon={Sparkles}
        description={description}
        control={
          // The same pickers as the chat's footer toolbar.
          <HStack gap={1}>
            <ModelPickerPopover
              options={modelOptions}
              activeKey={model || DEFAULT_VALUE}
              onSelect={(key) =>
                onChange({ [keys.model]: key === DEFAULT_VALUE ? "" : key })
              }
              triggerLabel={activeModel?.label ?? model}
              open={modelOpen}
              onOpenChange={setModelOpen}
            />
            <EffortPickerPopover
              options={[
                { value: DEFAULT_VALUE, name: "Default effort" },
                ...effortOptions,
              ]}
              value={effort || DEFAULT_VALUE}
              onSelect={(value) =>
                onChange({
                  [keys.effort]: value === DEFAULT_VALUE ? "" : value,
                })
              }
            />
            <PermissionModePopover
              options={ASK_BYPASS_OPTIONS}
              value={permission}
              onSelect={(value) =>
                onChange({ [keys.permission]: value as "ask" | "bypass" })
              }
              warn={permission === "bypass"}
              open={permissionOpen}
              onOpenChange={setPermissionOpen}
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
  // Same grouping as the chat's model picker (one section per backend), but
  // keyed by the bare model id since the default isn't tied to one backend.
  const modelOptions: PickerOption[] = [
    {
      key: DEFAULT_VALUE,
      label: "Backend default",
      subtitle: "Let each backend pick its own model",
      section: "Default",
    },
  ];
  const seenModels = new Set<string>();
  for (const backend of backends.filter((b) => b.enabled)) {
    const models =
      backend.kind === "acp"
        ? (acpCatalog
            .find((agent) => agent.id === backend.id)
            ?.modelOptions?.options.map((o) => ({
              value: o.value,
              name: o.name,
            })) ?? [])
        : [
            ...(backend.model ? [backend.model] : []),
            ...(modelsByBackend[backend.id]?.map((m) => m.name) ?? []),
          ].map((value) => ({ value, name: value }));
    const subtitle =
      backend.kind === "ollama"
        ? "Ollama"
        : backend.kind === "acp"
          ? "ACP"
          : "API";
    for (const m of models) {
      if (seenModels.has(m.value)) continue;
      seenModels.add(m.value);
      modelOptions.push({
        key: m.value,
        label: m.name,
        subtitle,
        section: backend.label,
      });
    }
  }
  const effortOptions = [...BASE_EFFORT_OPTIONS];
  for (const agent of acpCatalog) {
    for (const o of agent.effortOptions?.options ?? []) {
      if (!effortOptions.some((e) => e.value === o.value))
        effortOptions.push(o);
    }
  }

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
        effortOptions={effortOptions}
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
        effortOptions={effortOptions}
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
        effortOptions={effortOptions}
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
        effortOptions={effortOptions}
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
