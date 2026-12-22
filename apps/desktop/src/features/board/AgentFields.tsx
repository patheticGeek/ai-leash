import type {
  AgentDefaults,
  BackendConfig,
  TaskAgentSettings,
} from "@ai-leash/core/types";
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
  type PickerOption,
} from "@ai-leash/ui/composer";
import {
  useBackendModels,
  useBackends,
  useDefaultBackendId,
} from "../../data/backends";
import { usePreference } from "../../data/preferences";
import { useAcpAgentCatalog } from "../../lib/acpCatalogQuery";
import { isPermissionMode } from "../../store";
import { optionKey, parseOptionKey } from "../thread/hooks/useThread";

const SETTINGS_DEFAULT = "__settings_default__";
const NATIVE_EFFORT = ["low", "medium", "high"];

// The agents a task can run on, the one Settings > Threads > Task thread falls
// back to, and what each offers.
function useTaskAgents() {
  const backends = useBackends();
  const modelsByBackend = useBackendModels();
  const catalog = useAcpAgentCatalog();
  const taskThreadBackendId = usePreference("taskThreadDefaultBackend");
  const defaultBackendId = useDefaultBackendId();
  const configured = backends.find(
    (b) => b.id === taskThreadBackendId && isUsable(b),
  );
  const acpEntry = (backend: BackendConfig | undefined) =>
    backend?.kind === "acp"
      ? catalog.find((c) => c.id === backend.id)
      : undefined;
  return {
    backends,
    // Settings names an agent of its own for task threads.
    isConfigured: configured !== undefined,
    fallbackId: configured?.id ?? defaultBackendId,
    modelsOf: (backend: BackendConfig) =>
      backend.kind === "acp"
        ? acpEntry(backend)?.modelOptions?.options
        : modelsByBackend[backend.id]?.map((m) => ({
            value: m.name,
            name: m.name,
          })),
    effortOf: (backend: BackendConfig | undefined) =>
      backend?.kind === "acp"
        ? (acpEntry(backend)?.effortOptions?.options ?? [])
        : NATIVE_EFFORT.map((t) => ({ value: t, name: t })),
    // An ACP agent's own modes; undefined for one that has none, which takes
    // AI Leash's permission levels.
    modesOf: (backend: BackendConfig | undefined) =>
      acpEntry(backend)?.modeOptions?.options,
  };
}

// What to start a task with: the agent, and its model, effort level and
// permission. Unset ones use the task's saved values, then Settings.
export function StartAgentFields({
  value,
  onChange,
}: {
  value: AgentDefaults;
  onChange: (value: AgentDefaults) => void;
}) {
  const { backends, fallbackId, modelsOf, effortOf, modesOf } = useTaskAgents();
  const backend = backends.find(
    (b) => b.id === (value.backendId ?? fallbackId),
  );
  const modes = modesOf(backend);
  const effortOptions = effortOf(backend);
  const inherited = "Default";
  const unsetLabel = !value.backendId
    ? inherited
    : backend?.kind === "acp"
      ? "Agent default"
      : "Default";
  const set = (patch: Partial<AgentDefaults>) =>
    onChange({ ...value, ...patch });

  const model: AgentChoice | AgentModelText =
    backend?.kind === "openAiCompatible"
      ? {
          text: value.model ?? "",
          placeholder: !value.backendId
            ? inherited
            : backend.model || "Model id",
          onTextChange: (text) => set({ model: text || null }),
        }
      : {
          value: value.model,
          unsetLabel,
          options: (backend && modelsOf(backend)) ?? [],
          isDisabled: !backend,
          onChange: (picked) => set({ model: picked }),
        };

  return (
    <StartAgentFieldsView
      agent={{
        value: value.backendId,
        unsetLabel: inherited,
        options: backends
          .filter((b) => isUsable(b) || b.id === value.backendId)
          .map((b) => ({ value: b.id, name: b.label })),
        // Another agent's model, effort level and mode don't carry over.
        onChange: (backendId) =>
          set({ backendId, model: null, effort: null, agentMode: null }),
      }}
      model={model}
      effort={{
        value: value.effort,
        unsetLabel,
        options: effortOptions,
        isDisabled: !backend || effortOptions.length === 0,
        onChange: (effort) => set({ effort }),
      }}
      permission={
        modes
          ? {
              value: value.agentMode,
              unsetLabel,
              options: modes.map((m) => ({ value: m.value, name: m.name })),
              onChange: (agentMode) => set({ agentMode }),
            }
          : {
              value: value.permissionMode,
              unsetLabel: inherited,
              options: PERMISSION_LEVEL_OPTIONS.map((o) => ({
                value: o.value,
                name: o.label,
              })),
              onChange: (level) =>
                set({ permissionMode: isPermissionMode(level) ? level : null }),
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
  value: TaskAgentSettings;
  onChange: (value: TaskAgentSettings) => void;
}) {
  const { backends, isConfigured, fallbackId, modelsOf, effortOf, modesOf } =
    useTaskAgents();
  const taskThreadModel = usePreference("taskThreadDefaultModel");
  const backendId = value.modelBackendId ?? fallbackId;
  const backend = backends.find((b) => b.id === backendId && isUsable(b));
  const modes = modesOf(backend);

  const set = (patch: Partial<TaskAgentSettings>) =>
    onChange({
      modelBackendId: value.modelBackendId ?? null,
      model: value.model ?? null,
      effort: value.effort ?? null,
      agentMode: value.agentMode ?? null,
      permissionMode: value.permissionMode ?? null,
      ...patch,
    });

  const modelOptions: PickerOption[] = backends
    .filter(isUsable)
    .flatMap((b) => {
      const models = modelsOf(b);
      const subtitle =
        b.kind === "ollama" ? "Ollama" : b.kind === "acp" ? "ACP" : "API";
      return [
        {
          key: optionKey(b.id, null),
          label: models?.length ? `${b.label}'s default` : b.label,
          subtitle,
          section: b.label,
        },
        ...(models ?? []).map((m) => ({
          key: optionKey(b.id, m.value),
          label: m.name,
          subtitle,
          section: b.label,
        })),
      ];
    });
  const modelKey = value.modelBackendId
    ? optionKey(value.modelBackendId, value.model ?? null)
    : value.model
      ? optionKey(fallbackId, value.model)
      : SETTINGS_DEFAULT;
  // What Settings > Threads > Task thread resolves to, for the picker's
  // Settings default row.
  const settingsModel = taskThreadModel
    ? (modelOptions.find(
        (o) => o.key === optionKey(fallbackId, taskThreadModel),
      )?.label ?? taskThreadModel)
    : null;
  const settingsAgent =
    backends.find((b) => b.id === fallbackId)?.label ?? "the agent";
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
      : (modelOptions.find((o) => o.key === modelKey)?.label ??
        value.model ??
        backends.find((b) => b.id === value.modelBackendId)?.label ??
        value.modelBackendId ??
        "Settings default");

  function selectModel(key: string) {
    const [id, model] =
      key === SETTINGS_DEFAULT ? [null, null] : parseOptionKey(key);
    set({
      modelBackendId: id,
      model,
      // Another agent's effort level and mode don't carry over.
      ...((id ?? fallbackId) !== backendId
        ? { effort: null, agentMode: null }
        : {}),
    });
  }

  return (
    <TaskAgentFieldsView
      model={{
        options: modelOptions,
        defaultOption: settingsDefault,
        activeKey: modelKey,
        label: modelLabel,
        onSelect: selectModel,
      }}
      effort={{
        options: [
          { value: SETTINGS_DEFAULT, name: "Settings default" },
          ...effortOf(backend),
        ],
        value: value.effort ?? SETTINGS_DEFAULT,
        onSelect: (effort) =>
          set({ effort: effort === SETTINGS_DEFAULT ? null : effort }),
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
          (modes ? value.agentMode : value.permissionMode) ?? SETTINGS_DEFAULT,
        isWarning: !modes && value.permissionMode === "full-access",
        onSelect: (picked) => {
          if (modes) {
            set({ agentMode: picked === SETTINGS_DEFAULT ? null : picked });
          } else {
            set({ permissionMode: isPermissionMode(picked) ? picked : null });
          }
        },
      }}
    />
  );
}
