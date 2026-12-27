import type { ThreadPick } from "@ai-leash/core/types";
import { isUsable } from "@ai-leash/core/workspace";
import {
  type AgentChoice,
  type AgentModelText,
  StartAgentFields as StartAgentFieldsView,
  TaskAgentFields as TaskAgentFieldsView,
} from "@ai-leash/ui/board";
import {
  PERMISSION_LEVEL_OPTIONS,
  type PickerDefault,
} from "@ai-leash/ui/composer";
import { useAgentConfigs, useDefaultAgent } from "../../data/agentSettings";
import { useAgents } from "../../data/agents";
import { usePreference } from "../../data/preferences";
import { modelRows, optionKey, parseOptionKey } from "../../lib/agentOptions";
import { isPermissionMode, levelOf, permissionOf } from "../../store";

const SETTINGS_DEFAULT = "__settings_default__";

const permissionNamed = (level: string | null) =>
  isPermissionMode(level) ? permissionOf(level) : undefined;

// The agents a task can run on, the one Settings > Threads > Task thread falls
// back to, and what each offers.
function useTaskAgents() {
  const configs = useAgentConfigs();
  const agents = useAgents();
  const taskThreadBackendId = usePreference("taskThreadDefaultBackend");
  const defaultId = useDefaultAgent();
  const configured = configs.find(
    (c) => c.id === taskThreadBackendId && isUsable(c),
  );
  return {
    configs,
    // Settings names an agent of its own for task threads.
    isConfigured: configured !== undefined,
    fallbackId: configured?.id ?? defaultId,
    rows: modelRows(agents, configs, true),
    // What one of them offers. No `mode`: it takes AI Leash's permission levels.
    offeredBy: (id: string | null | undefined) =>
      agents.find((agent) => agent.id === id),
  };
}

// What to start a task with: the agent, and its model, effort level and
// permission. Unset ones use the task's saved values, then Settings.
export function StartAgentFields({
  value,
  onChange,
}: {
  value: ThreadPick;
  onChange: (value: ThreadPick) => void;
}) {
  const { configs, fallbackId, offeredBy } = useTaskAgents();
  const config = configs.find((c) => c.id === (value.agent ?? fallbackId));
  const offered = offeredBy(config?.id);
  const modes = offered?.mode?.options;
  const effortOptions = offered?.effort?.options ?? [];
  const inherited = "Default";
  const unsetLabel = !value.agent
    ? inherited
    : config?.kind === "acp"
      ? "Agent default"
      : "Default";
  const set = (patch: ThreadPick) => onChange({ ...value, ...patch });

  const model: AgentChoice | AgentModelText =
    config?.kind === "openai_compatible"
      ? {
          text: value.model ?? "",
          placeholder: !value.agent ? inherited : config.model || "Model id",
          onTextChange: (text) => set({ model: text || undefined }),
        }
      : {
          value: value.model,
          unsetLabel,
          options: offered?.models ?? [],
          isDisabled: !config,
          onChange: (picked) => set({ model: picked ?? undefined }),
        };

  return (
    <StartAgentFieldsView
      agent={{
        value: value.agent,
        unsetLabel: inherited,
        options: configs
          .filter((c) => isUsable(c) || c.id === value.agent)
          .map((c) => ({ value: c.id, name: c.name })),
        // Another agent's model, effort level and mode don't carry over.
        onChange: (agent) =>
          onChange({ agent: agent ?? undefined, permission: value.permission }),
      }}
      model={model}
      effort={{
        value: value.effort,
        unsetLabel,
        options: effortOptions,
        isDisabled: !config || effortOptions.length === 0,
        onChange: (effort) => set({ effort: effort ?? undefined }),
      }}
      permission={
        modes
          ? {
              value: value.mode,
              unsetLabel,
              options: modes.map((m) => ({ value: m.value, name: m.name })),
              onChange: (mode) => set({ mode: mode ?? undefined }),
            }
          : {
              value: levelOf(value.permission),
              unsetLabel: inherited,
              options: PERMISSION_LEVEL_OPTIONS.map((o) => ({
                value: o.value,
                name: o.label,
              })),
              onChange: (level) => set({ permission: permissionNamed(level) }),
            }
      }
    />
  );
}

// A task's saved overrides; "Settings default" for the ones it leaves to
// Settings > Threads > Task thread.
export function TaskAgentFields({
  value,
  onChange,
}: {
  value: ThreadPick;
  onChange: (value: ThreadPick) => void;
}) {
  const { configs, isConfigured, fallbackId, rows, offeredBy } =
    useTaskAgents();
  const taskThreadModel = usePreference("taskThreadDefaultModel");
  const backendId = value.agent ?? fallbackId;
  const offered = offeredBy(backendId);
  const modes = offered?.mode?.options;

  const set = (patch: ThreadPick) => onChange({ ...value, ...patch });

  const modelKey = value.agent
    ? optionKey(value.agent, value.model ?? null)
    : value.model
      ? optionKey(fallbackId, value.model)
      : SETTINGS_DEFAULT;
  // What Settings > Threads > Task thread resolves to, for the picker's
  // Settings default row.
  const settingsModel = taskThreadModel
    ? (rows.find((o) => o.key === optionKey(fallbackId, taskThreadModel))
        ?.label ?? taskThreadModel)
    : null;
  const settingsAgent =
    configs.find((c) => c.id === fallbackId)?.name ?? "the agent";
  const settingsDefault: PickerDefault = {
    key: SETTINGS_DEFAULT,
    label: "Settings default",
    description: isConfigured
      ? `Uses Settings > Threads > Task thread: ${settingsAgent}, ${settingsModel ?? "on its default model"}.`
      : `Settings > Threads > Task thread sets no agent, so tasks use the default agent: ${settingsAgent}, ${settingsModel ?? "on its default model"}.`,
  };
  const modelLabel =
    modelKey === SETTINGS_DEFAULT
      ? "Settings default"
      : (rows.find((o) => o.key === modelKey)?.label ??
        value.model ??
        configs.find((c) => c.id === value.agent)?.name ??
        value.agent ??
        "Settings default");

  function selectModel(key: string) {
    const [id, model] =
      key === SETTINGS_DEFAULT ? [null, null] : parseOptionKey(key);
    set({
      agent: id ?? undefined,
      model: model ?? undefined,
      // Another agent's effort level and mode don't carry over.
      ...((id ?? fallbackId) !== backendId
        ? { effort: undefined, mode: undefined }
        : {}),
    });
  }

  return (
    <TaskAgentFieldsView
      model={{
        options: rows,
        defaultOption: settingsDefault,
        activeKey: modelKey,
        label: modelLabel,
        onSelect: selectModel,
      }}
      effort={{
        options: [
          { value: SETTINGS_DEFAULT, name: "Settings default" },
          ...(offered?.effort?.options ?? []),
        ],
        value: value.effort ?? SETTINGS_DEFAULT,
        onSelect: (effort) =>
          set({ effort: effort === SETTINGS_DEFAULT ? undefined : effort }),
      }}
      permission={{
        options: [
          {
            value: SETTINGS_DEFAULT,
            label: "Settings default",
            subtitle: "Uses Settings > Threads > Task thread",
          },
          ...(modes
            ? modes.map((m) => ({
                value: m.value,
                label: m.name,
                subtitle: m.description ?? null,
              }))
            : PERMISSION_LEVEL_OPTIONS),
        ],
        value:
          (modes ? value.mode : levelOf(value.permission)) ?? SETTINGS_DEFAULT,
        isWarning: !modes && value.permission === "full_access",
        onSelect: (picked) => {
          if (modes) {
            set({ mode: picked === SETTINGS_DEFAULT ? undefined : picked });
          } else {
            set({ permission: permissionNamed(picked) });
          }
        },
      }}
    />
  );
}
