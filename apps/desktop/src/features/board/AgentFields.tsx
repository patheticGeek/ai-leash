import type { ComposerParams, ThreadPick } from "@ai-leash/core/types";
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
import { useAgentConfigs } from "../../data/agentSettings";
import { useAgents } from "../../data/agents";
import { useComposer } from "../../data/composer";
import { usePreference } from "../../data/preferences";
import { modelRows, optionKey, parseOptionKey } from "../../lib/agentOptions";
import { isPermissionMode, levelOf, permissionOf } from "../../store";

const SETTINGS_DEFAULT = "__settings_default__";

const permissionNamed = (level: string | null) =>
  isPermissionMode(level) ? permissionOf(level) : undefined;

// The agents a task can run on, who would work on `task` were no other picked
// for it, and what each offers.
function useTaskAgents(task: NonNullable<ComposerParams["task"]>) {
  const configs = useAgentConfigs();
  const agents = useAgents();
  const { agent } = usePreference("taskThreads");
  // The host's to say: Settings > Threads > Task thread, or what it falls back
  // to. Undefined until it has.
  const fallback = useComposer({ task })?.options;
  const fallbackId = fallback?.agent.id ?? "";
  return {
    configs,
    // Settings names an agent of its own for task threads.
    isConfigured: agent === fallbackId,
    fallbackId,
    fallbackModel: fallback?.modelName ?? fallback?.model,
    rows: modelRows(agents, configs, true),
    // What one of them offers. No `mode`: it takes AI Leash's permission levels.
    offeredBy: (id: string | null | undefined) =>
      agents.find((agent) => agent.id === id),
  };
}

// What to start a task with: the agent, and its model, effort level and
// permission. Unset ones use the task's saved values, then Settings.
export function StartAgentFields({
  task,
  value,
  onChange,
}: {
  // The task's size and saved pick, which what's left unset here falls back to.
  task: NonNullable<ComposerParams["task"]>;
  value: ThreadPick;
  onChange: (value: ThreadPick) => void;
}) {
  const { configs, fallbackId, offeredBy } = useTaskAgents(task);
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
  const { configs, isConfigured, fallbackId, fallbackModel, rows, offeredBy } =
    useTaskAgents({});
  const backendId = value.agent ?? fallbackId;
  const offered = offeredBy(backendId);
  const modes = offered?.mode?.options;

  const set = (patch: ThreadPick) => onChange({ ...value, ...patch });

  const modelKey = value.agent
    ? optionKey(value.agent, value.model ?? null)
    : value.model
      ? optionKey(fallbackId, value.model)
      : SETTINGS_DEFAULT;
  // For the picker's Settings default row.
  const settingsAgent =
    configs.find((c) => c.id === fallbackId)?.name ?? "the agent";
  const settingsDefault: PickerDefault = {
    key: SETTINGS_DEFAULT,
    label: "Settings default",
    description: isConfigured
      ? `Uses Settings > Threads > Task thread: ${settingsAgent}, ${fallbackModel ?? "on its default model"}.`
      : `Settings > Threads > Task thread sets no agent, so tasks use the default agent: ${settingsAgent}, ${fallbackModel ?? "on its default model"}.`,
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
