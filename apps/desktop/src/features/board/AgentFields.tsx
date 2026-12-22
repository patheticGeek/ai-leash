import type {
  AgentDefaults,
  TaskAgentSettings,
  ThreadSummary,
} from "@ai-leash/core/types";
import {
  MetadataList,
  MetadataListItem,
} from "@astryxdesign/core/MetadataList";
import { Selector } from "@astryxdesign/core/Selector";
import { HStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import * as stylex from "@stylexjs/stylex";
import {
  Cpu,
  Lightbulb,
  type LucideIcon,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  isUsable,
  useBackendModels,
  useBackends,
  useDefaultBackendId,
} from "../../data/backends";
import { usePreference } from "../../data/preferences";
import { useAcpAgentCatalog } from "../../lib/acpCatalogQuery";
import { isPermissionMode } from "../../store";
import EffortPickerPopover from "../thread/components/popovers/EffortPickerPopover";
import ModelPickerPopover, {
  type PickerDefault,
  type PickerOption,
} from "../thread/components/popovers/ModelPickerPopover";
import PermissionModePopover from "../thread/components/popovers/PermissionModePopover";
import { PERMISSION_LEVEL_OPTIONS } from "../thread/components/popovers/permissionModes";
import { optionKey, parseOptionKey } from "../thread/hooks/useThread";

const styles = stylex.create({
  // A picker at its content width, pulled back by a ghost button's inline
  // padding (Astryx Button: `--spacing-3`) so its icon lines up with the
  // values in the rows around it. A grid track that sizes to the content
  // but may shrink: the model picker's popover wraps its trigger in an
  // element that can't be styled, and only a stretched grid item makes it
  // fit the rail, so a long model name truncates instead of running out.
  picker: {
    display: "grid",
    gridTemplateColumns: "minmax(0, max-content)",
    minWidth: 0,
    marginInlineStart: `calc(-1 * ${spacingVars["--spacing-3"]})`,
  },
});

// Stands for "unset: fall back to `inheritLabel`" as a real option, so the
// fallback shows by name instead of as an empty placeholder.
const UNSET = "unset";
const SETTINGS_DEFAULT = "__settings_default__";
const NATIVE_EFFORT = ["low", "medium", "high"];
const PERMISSION_LEVELS = PERMISSION_LEVEL_OPTIONS.map((o) => ({
  value: o.value,
  name: o.label,
}));

function OptionSelect({
  label,
  value,
  onChange,
  unsetLabel,
  options,
  icon,
  disabled,
  width,
}: {
  label: string;
  value: string | null | undefined;
  onChange: (value: string | null) => void;
  unsetLabel: string;
  options: { value: string; name: string }[];
  icon: LucideIcon;
  disabled?: boolean;
  width?: string;
}) {
  return (
    <Selector
      label={label}
      isLabelHidden
      variant="ghost"
      size="sm"
      width={width}
      startIcon={icon}
      value={value ?? UNSET}
      onChange={(v) => onChange(v === UNSET ? null : v)}
      isDisabled={disabled}
      options={[
        { value: UNSET, label: unsetLabel },
        ...(options.length > 0 ? [{ type: "divider" as const }] : []),
        ...options.map((o) => ({ value: o.value, label: o.name })),
      ]}
    />
  );
}

type AgentFieldsProps =
  | {
      mode: "start";
      value: AgentDefaults;
      onChange: (value: AgentDefaults) => void;
      inheritLabel: string;
    }
  | {
      mode: "task";
      value: TaskAgentSettings;
      onChange: (value: TaskAgentSettings) => void;
      inheritLabel: string;
    };

export default function AgentFields(props: AgentFieldsProps) {
  const { mode, value, inheritLabel } = props;
  const backends = useBackends();
  const modelsByBackend = useBackendModels();
  const catalog = useAcpAgentCatalog();
  const taskThreadBackendId = usePreference("taskThreadDefaultBackend");
  const taskThreadModel = usePreference("taskThreadDefaultModel");
  const defaultBackendId = useDefaultBackendId();
  const [modelOpen, setModelOpen] = useState(false);
  const [permissionOpen, setPermissionOpen] = useState(false);
  const configuredBackend = backends.find(
    (b) => b.id === taskThreadBackendId && isUsable(b),
  );
  const taskDefaultBackendId = configuredBackend?.id ?? defaultBackendId;
  const backendId =
    mode === "start"
      ? (value.backendId ?? taskDefaultBackendId)
      : (value.modelBackendId ?? taskDefaultBackendId);
  const backend = backends.find(
    (b) => b.id === backendId && (isUsable(b) || mode === "start"),
  );
  const acp =
    backend?.kind === "acp"
      ? catalog.find((c) => c.id === backend.id)
      : undefined;
  const agentDefault = backend?.kind === "acp" ? "Agent default" : "Default";

  const modelOptions =
    backend?.kind === "ollama"
      ? (modelsByBackend[backend.id] ?? []).map((m) => ({
          value: m.name,
          name: m.name,
        }))
      : (acp?.modelOptions?.options ?? []);
  const effortOptions =
    backend?.kind === "acp"
      ? (acp?.effortOptions?.options ?? [])
      : NATIVE_EFFORT.map((t) => ({ value: t, name: t }));
  const modes = acp?.modeOptions?.options;

  const set = (patch: Partial<TaskAgentSettings>) => {
    if (mode === "start") {
      props.onChange({ ...value, ...patch });
    } else {
      props.onChange({
        modelBackendId: value.modelBackendId ?? null,
        model: value.model ?? null,
        effort: value.effort ?? null,
        agentMode: value.agentMode ?? null,
        permissionMode: value.permissionMode ?? null,
        ...patch,
      });
    }
  };

  const taskModelOptions: PickerOption[] = [
    ...backends.filter(isUsable).flatMap((b) => {
      const models =
        b.kind === "acp"
          ? catalog.find((c) => c.id === b.id)?.modelOptions?.options
          : modelsByBackend[b.id]?.map((m) => ({
              value: m.name,
              name: m.name,
            }));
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
    }),
  ];
  const taskModelKey = value.modelBackendId
    ? optionKey(value.modelBackendId, value.model ?? null)
    : value.model
      ? optionKey(taskDefaultBackendId, value.model)
      : SETTINGS_DEFAULT;
  // What Settings > Threads > Task thread resolves to, for the picker's
  // Settings default row.
  const settingsModel = taskThreadModel
    ? (taskModelOptions.find(
        (o) => o.key === optionKey(taskDefaultBackendId, taskThreadModel),
      )?.label ?? taskThreadModel)
    : null;
  const settingsAgent =
    backends.find((b) => b.id === taskDefaultBackendId)?.label ?? "the agent";
  const settingsDefault: PickerDefault = {
    key: SETTINGS_DEFAULT,
    label: "Settings default",
    description: configuredBackend
      ? `Uses Settings > Threads > Task thread: ${settingsAgent}, ${settingsModel ?? "on its default model"}.`
      : `Settings > Threads > Task thread sets no agent, so tasks use the default agent: ${settingsAgent}, ${settingsModel ?? "on its default model"}.`,
  };
  const taskModelLabel =
    (taskModelKey === SETTINGS_DEFAULT ? "Settings default" : undefined) ??
    taskModelOptions.find((o) => o.key === taskModelKey)?.label ??
    value.model ??
    backends.find((b) => b.id === value.modelBackendId)?.label ??
    value.modelBackendId ??
    "Settings default";

  const fields: [string, ReactNode][] = [
    [
      "Model",
      mode === "task" ? (
        <ModelPickerPopover
          key="Model"
          options={taskModelOptions}
          defaultOption={settingsDefault}
          activeKey={taskModelKey}
          triggerLabel={taskModelLabel}
          open={modelOpen}
          onOpenChange={setModelOpen}
          onSelect={(key) => {
            if (key === SETTINGS_DEFAULT) {
              set({
                modelBackendId: null,
                model: null,
                ...(backendId !== taskDefaultBackendId
                  ? { effort: null, agentMode: null }
                  : {}),
              });
            } else {
              const [id, model] = parseOptionKey(key);
              set({
                modelBackendId: id,
                model,
                ...(id !== backendId ? { effort: null, agentMode: null } : {}),
              });
            }
            setModelOpen(false);
          }}
        />
      ) : backend?.kind === "openAiCompatible" ? (
        <TextInput
          key="Model"
          label="Model"
          isLabelHidden
          size="sm"
          width="100%"
          value={value.model ?? ""}
          onChange={(model) => set({ model: model || null })}
          placeholder={
            !value.backendId ? inheritLabel : backend.model || "Model id"
          }
        />
      ) : (
        <OptionSelect
          key="Model"
          label="Model"
          icon={Sparkles}
          value={value.model}
          unsetLabel={!value.backendId ? inheritLabel : agentDefault}
          options={modelOptions}
          disabled={!backend}
          onChange={(model) => set({ model })}
        />
      ),
    ],
    [
      "Effort",
      mode === "task" ? (
        <EffortPickerPopover
          key="Effort"
          options={[
            { value: SETTINGS_DEFAULT, name: "Settings default" },
            ...effortOptions,
          ]}
          value={value.effort ?? SETTINGS_DEFAULT}
          onSelect={(effort) =>
            set({ effort: effort === SETTINGS_DEFAULT ? null : effort })
          }
        />
      ) : (
        <OptionSelect
          key="Effort"
          label="Effort"
          icon={Lightbulb}
          value={value.effort}
          unsetLabel={!value.backendId ? inheritLabel : agentDefault}
          options={effortOptions}
          disabled={!backend || effortOptions.length === 0}
          onChange={(effort) => set({ effort })}
        />
      ),
    ],
    [
      "Permission",
      mode === "task" ? (
        <PermissionModePopover
          key="Permission"
          options={[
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
          ]}
          value={
            (modes ? value.agentMode : value.permissionMode) ?? SETTINGS_DEFAULT
          }
          onSelect={(selected) => {
            if (modes) {
              set({
                agentMode: selected === SETTINGS_DEFAULT ? null : selected,
              });
            } else if (isPermissionMode(selected)) {
              set({ permissionMode: selected });
            } else {
              set({ permissionMode: null });
            }
            setPermissionOpen(false);
          }}
          warn={!modes && value.permissionMode === "full-access"}
          open={permissionOpen}
          onOpenChange={setPermissionOpen}
        />
      ) : modes ? (
        <OptionSelect
          key="Permission"
          label="Permission"
          icon={ShieldCheck}
          value={value.agentMode}
          unsetLabel={!value.backendId ? inheritLabel : agentDefault}
          options={modes.map((m) => ({ value: m.value, name: m.name }))}
          onChange={(agentMode) => set({ agentMode })}
        />
      ) : (
        <OptionSelect
          key="Permission"
          label="Permission"
          icon={ShieldCheck}
          value={value.permissionMode}
          unsetLabel={inheritLabel}
          options={PERMISSION_LEVELS}
          onChange={(permissionMode) =>
            set({
              permissionMode: isPermissionMode(permissionMode)
                ? permissionMode
                : null,
            })
          }
        />
      ),
    ],
  ];

  return (
    <>
      {mode === "start" && (
        <MetadataList>
          <MetadataListItem label="Agent">
            <OptionSelect
              label="Agent"
              icon={Cpu}
              value={value.backendId}
              unsetLabel={inheritLabel}
              options={backends
                .filter((b) => isUsable(b) || b.id === value.backendId)
                .map((b) => ({ value: b.id, name: b.label }))}
              onChange={(backendId) =>
                props.onChange({
                  ...value,
                  backendId,
                  model: null,
                  effort: null,
                  agentMode: null,
                })
              }
            />
          </MetadataListItem>
          {fields.map(([label, control]) => (
            <MetadataListItem key={label} label={label}>
              {control}
            </MetadataListItem>
          ))}
        </MetadataList>
      )}
      {/* The same label | value rows as the started task's `AgentSummary`
          and the rail's Checkout. The pickers are the composer's ghost
          buttons: each sized to its content (not stretched, which centred
          some and not others), pulled back by the button's own padding so
          its icon lines up with the other rows' values. */}
      {mode === "task" && (
        <MetadataList>
          {fields.map(([label, control]) => (
            <MetadataListItem key={label} label={label}>
              <HStack xstyle={styles.picker}>{control}</HStack>
            </MetadataListItem>
          ))}
        </MetadataList>
      )}
    </>
  );
}

// What a started task's thread actually runs with — plain values in the same
// rows, since the agent is the thread's to change from here on.
export function AgentSummary({
  thread,
}: {
  thread: ThreadSummary | undefined;
}) {
  const backends = useBackends();
  const catalog = useAcpAgentCatalog();
  const backend = backends.find((b) => b.id === thread?.backend);
  const acp = catalog.find((c) => c.id === backend?.id);
  const named = (
    value: string | null | undefined,
    options: { value: string; name: string }[] | undefined,
  ) => options?.find((o) => o.value === value)?.name ?? value;
  const permission = thread?.agentMode
    ? named(thread.agentMode, acp?.modeOptions?.options)
    : (PERMISSION_LEVEL_OPTIONS.find((o) => o.value === thread?.permissionMode)
        ?.label ?? "Ask first");
  const rows: [string, string | null | undefined][] = [
    ["Agent", backend?.label ?? thread?.backend],
    ["Model", named(thread?.model, acp?.modelOptions?.options)],
    ["Effort", named(thread?.effort, acp?.effortOptions?.options)],
    ["Permission", permission],
  ];
  return (
    <MetadataList>
      {rows.map(([label, value]) => (
        <MetadataListItem key={label} label={label}>
          <Text color={value ? "primary" : "secondary"}>
            {value || "Default"}
          </Text>
        </MetadataListItem>
      ))}
    </MetadataList>
  );
}
