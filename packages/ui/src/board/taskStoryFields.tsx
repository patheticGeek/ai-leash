// The dialogs' stories' agent rows: the views as an app would fill them,
// from two agents that are always there.

import type { AgentDefaults, TaskAgentSettings } from "@ai-leash/core/types";
import { PERMISSION_LEVEL_OPTIONS } from "../composer/permissionModes";
import { StartAgentFields, TaskAgentFields } from "./AgentFields";

const AGENTS = [
  { value: "claude", name: "Claude Code" },
  { value: "copilot", name: "GitHub Copilot" },
];
const MODELS = [
  { value: "opus", name: "Opus" },
  { value: "sonnet", name: "Sonnet" },
];
const LEVELS = ["low", "medium", "high"].map((v) => ({ value: v, name: v }));
const DEFAULT = "default";

const levelOf = (value: string | null) =>
  PERMISSION_LEVEL_OPTIONS.some((o) => o.value === value)
    ? (value as TaskAgentSettings["permissionMode"])
    : null;

export function StoryStartFields({
  value,
  onChange,
}: {
  value: AgentDefaults;
  onChange: (value: AgentDefaults) => void;
}) {
  const set = (patch: AgentDefaults) => onChange({ ...value, ...patch });
  return (
    <StartAgentFields
      agent={{
        value: value.backendId,
        unsetLabel: "Default",
        options: AGENTS,
        onChange: (backendId) => set({ backendId }),
      }}
      model={
        // An agent whose models aren't listed takes one typed by hand.
        value.backendId === "copilot"
          ? {
              text: value.model ?? "",
              placeholder: "Model id",
              onTextChange: (model) => set({ model: model || null }),
            }
          : {
              value: value.model,
              unsetLabel: "Default",
              options: MODELS,
              onChange: (model) => set({ model }),
            }
      }
      effort={{
        value: value.effort,
        unsetLabel: "Default",
        options: LEVELS,
        onChange: (effort) => set({ effort }),
      }}
      permission={{
        value: value.permissionMode,
        unsetLabel: "Default",
        options: PERMISSION_LEVEL_OPTIONS.map((o) => ({
          value: o.value,
          name: o.label,
        })),
        onChange: (level) => set({ permissionMode: levelOf(level) }),
      }}
    />
  );
}

export function StoryTaskFields({
  value,
  onChange,
}: {
  value: TaskAgentSettings;
  onChange: (value: TaskAgentSettings) => void;
}) {
  const set = (patch: TaskAgentSettings) => onChange({ ...value, ...patch });
  const orNull = (picked: string) => (picked === DEFAULT ? null : picked);
  return (
    <TaskAgentFields
      model={{
        options: MODELS.map((m) => ({
          key: m.value,
          label: m.name,
          subtitle: "ACP",
          section: "Claude Code",
        })),
        defaultOption: {
          key: DEFAULT,
          label: "Settings default",
          description: "Uses Settings > Threads > Task thread.",
        },
        activeKey: value.model ?? DEFAULT,
        label:
          MODELS.find((m) => m.value === value.model)?.name ??
          "Settings default",
        onSelect: (key) => set({ model: orNull(key) }),
      }}
      effort={{
        options: [{ value: DEFAULT, name: "Settings default" }, ...LEVELS],
        value: value.effort ?? DEFAULT,
        onSelect: (effort) => set({ effort: orNull(effort) }),
      }}
      permission={{
        options: [
          { value: DEFAULT, label: "Settings default", subtitle: null },
          ...PERMISSION_LEVEL_OPTIONS,
        ],
        value: value.permissionMode ?? DEFAULT,
        isWarning: value.permissionMode === "full-access",
        onSelect: (level) => set({ permissionMode: levelOf(level) }),
      }}
    />
  );
}
