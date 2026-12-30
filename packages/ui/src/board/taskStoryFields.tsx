// The dialogs' stories' agent rows: the views as an app would fill them,
// from two agents that are always there.

import type { Permission, ThreadPick } from "@ai-leash/core/types";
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

// `ThreadPick`'s name of a level, and the picker's.
const permissionOf = (level: string | null) =>
  PERMISSION_LEVEL_OPTIONS.some((o) => o.value === level)
    ? (level?.replace("-", "_") as Permission)
    : undefined;
const levelOf = (permission: Permission | undefined) =>
  permission?.replace("_", "-");

export function StoryStartFields({
  value,
  onChange,
}: {
  value: ThreadPick;
  onChange: (value: ThreadPick) => void;
}) {
  const set = (patch: ThreadPick) => onChange({ ...value, ...patch });
  return (
    <StartAgentFields
      agent={{
        value: value.agent,
        unsetLabel: "Default",
        options: AGENTS,
        onChange: (agent) => set({ agent: agent ?? undefined }),
      }}
      model={
        // An agent whose models aren't listed takes one typed by hand.
        value.agent === "copilot"
          ? {
              text: value.model ?? "",
              placeholder: "Model id",
              onTextChange: (model) => set({ model: model || undefined }),
            }
          : {
              value: value.model,
              unsetLabel: "Default",
              options: MODELS,
              onChange: (model) => set({ model: model ?? undefined }),
            }
      }
      effort={{
        value: value.effort,
        unsetLabel: "Default",
        options: LEVELS,
        onChange: (effort) => set({ effort: effort ?? undefined }),
      }}
      permission={{
        value: levelOf(value.permission),
        unsetLabel: "Default",
        options: PERMISSION_LEVEL_OPTIONS.map((o) => ({
          value: o.value,
          name: o.label,
        })),
        onChange: (level) => set({ permission: permissionOf(level) }),
      }}
    />
  );
}

export function StoryTaskFields({
  value,
  onChange,
}: {
  value: ThreadPick;
  onChange: (value: ThreadPick) => void;
}) {
  const set = (patch: ThreadPick) => onChange({ ...value, ...patch });
  const unlessDefault = (picked: string) =>
    picked === DEFAULT ? undefined : picked;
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
        onSelect: (key) => set({ model: unlessDefault(key) }),
      }}
      effort={{
        options: [{ value: DEFAULT, name: "Settings default" }, ...LEVELS],
        value: value.effort ?? DEFAULT,
        onSelect: (effort) => set({ effort: unlessDefault(effort) }),
      }}
      permission={{
        options: [
          { value: DEFAULT, label: "Settings default", subtitle: null },
          ...PERMISSION_LEVEL_OPTIONS,
        ],
        value: levelOf(value.permission) ?? DEFAULT,
        isWarning: value.permission === "full_access",
        onSelect: (level) => set({ permission: permissionOf(level) }),
      }}
    />
  );
}
