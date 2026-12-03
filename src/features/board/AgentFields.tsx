import {
  MetadataList,
  MetadataListItem,
} from "@astryxdesign/core/MetadataList";
import { Selector } from "@astryxdesign/core/Selector";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import {
  Cpu,
  Lightbulb,
  type LucideIcon,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  useBackendModels,
  useBackends,
  useDefaultBackendId,
} from "../../data/backends";
import { usePreference } from "../../data/preferences";
import { useAcpAgentCatalog } from "../../lib/acpCatalogQuery";
import type {
  AgentDefaults,
  ConversationSummary,
  TaskAgentSettings,
} from "../../lib/tauriApi";
import EffortPickerPopover from "../chat/components/popovers/EffortPickerPopover";
import ModelPickerPopover, {
  type PickerOption,
} from "../chat/components/popovers/ModelPickerPopover";
import PermissionModePopover, {
  ASK_BYPASS_OPTIONS,
} from "../chat/components/popovers/PermissionModePopover";
import { optionKey, parseOptionKey } from "../chat/hooks/useChatSession";

// Stands for "unset: fall back to `inheritLabel`" as a real option, so the
// fallback shows by name instead of as an empty placeholder.
const UNSET = "unset";
const SETTINGS_DEFAULT = "__settings_default__";
const NATIVE_THINKING = ["low", "medium", "high"];
const ASK_BYPASS = [
  { value: "ask", name: "Ask" },
  { value: "bypass", name: "Bypass" },
];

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
  const taskChatBackendId = usePreference("taskChatDefaultBackend");
  const defaultBackendId = useDefaultBackendId();
  const [modelOpen, setModelOpen] = useState(false);
  const [permissionOpen, setPermissionOpen] = useState(false);
  const configuredBackend = backends.find(
    (b) => b.id === taskChatBackendId && b.enabled,
  );
  const taskDefaultBackendId = configuredBackend?.id ?? defaultBackendId;
  const backendId =
    mode === "start"
      ? (value.backendId ?? taskDefaultBackendId)
      : (value.modelBackendId ?? taskDefaultBackendId);
  const backend = backends.find(
    (b) => b.id === backendId && (b.enabled || mode === "start"),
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
  const thinkingOptions =
    backend?.kind === "acp"
      ? (acp?.effortOptions?.options ?? [])
      : NATIVE_THINKING.map((t) => ({ value: t, name: t }));
  const modes = acp?.modeOptions?.options;

  const set = (patch: Partial<TaskAgentSettings>) => {
    if (mode === "start") {
      props.onChange({ ...value, ...patch });
    } else {
      props.onChange({
        modelBackendId: value.modelBackendId ?? null,
        model: value.model ?? null,
        thinking: value.thinking ?? null,
        agentMode: value.agentMode ?? null,
        permissionMode: value.permissionMode ?? null,
        ...patch,
      });
    }
  };

  const taskModelOptions: PickerOption[] = [
    {
      key: SETTINGS_DEFAULT,
      label: "Settings default",
      subtitle: "Uses Settings > Chat > Task chat",
      section: "Default",
    },
    ...backends
      .filter((b) => b.enabled)
      .flatMap((b) => {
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
  const taskModelLabel =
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
                  ? { thinking: null, agentMode: null }
                  : {}),
              });
            } else {
              const [id, model] = parseOptionKey(key);
              set({
                modelBackendId: id,
                model,
                ...(id !== backendId
                  ? { thinking: null, agentMode: null }
                  : {}),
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
      "Thinking",
      mode === "task" ? (
        <EffortPickerPopover
          key="Thinking"
          options={[
            { value: SETTINGS_DEFAULT, name: "Settings default" },
            ...thinkingOptions,
          ]}
          value={value.thinking ?? SETTINGS_DEFAULT}
          onSelect={(thinking) =>
            set({ thinking: thinking === SETTINGS_DEFAULT ? null : thinking })
          }
        />
      ) : (
        <OptionSelect
          key="Thinking"
          label="Thinking"
          icon={Lightbulb}
          value={value.thinking}
          unsetLabel={!value.backendId ? inheritLabel : agentDefault}
          options={thinkingOptions}
          disabled={!backend || thinkingOptions.length === 0}
          onChange={(thinking) => set({ thinking })}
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
              subtitle: "Uses Settings > Chat > Task chat",
            },
            ...(modes
              ? modes.map((m) => ({
                  value: m.value,
                  label: m.name,
                  subtitle: m.description ?? null,
                }))
              : ASK_BYPASS_OPTIONS),
          ]}
          value={
            (modes ? value.agentMode : value.permissionMode) ?? SETTINGS_DEFAULT
          }
          onSelect={(selected) => {
            if (modes) {
              set({
                agentMode: selected === SETTINGS_DEFAULT ? null : selected,
              });
            } else if (selected === "ask" || selected === "bypass") {
              set({ permissionMode: selected });
            } else {
              set({ permissionMode: null });
            }
            setPermissionOpen(false);
          }}
          warn={!modes && value.permissionMode === "bypass"}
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
          options={ASK_BYPASS}
          onChange={(permissionMode) =>
            set({
              permissionMode: permissionMode as "ask" | "bypass" | null,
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
                .filter((b) => b.enabled || b.id === value.backendId)
                .map((b) => ({ value: b.id, name: b.label }))}
              onChange={(backendId) =>
                props.onChange({
                  ...value,
                  backendId,
                  model: null,
                  thinking: null,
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
      {mode === "task" && (
        <VStack gap={2} width="100%">
          {fields.map(([label, control]) => (
            <VStack key={label} gap={1} width="100%">
              <Text type="supporting" color="secondary">
                {label}
              </Text>
              {control}
            </VStack>
          ))}
        </VStack>
      )}
    </>
  );
}

// What a started task's chat actually runs with — plain values in the same
// rows, since the agent is the chat's to change from here on.
export function AgentSummary({
  conversation,
}: {
  conversation: ConversationSummary | undefined;
}) {
  const backends = useBackends();
  const catalog = useAcpAgentCatalog();
  const backend = backends.find((b) => b.id === conversation?.backend);
  const acp = catalog.find((c) => c.id === backend?.id);
  const named = (
    value: string | null | undefined,
    options: { value: string; name: string }[] | undefined,
  ) => options?.find((o) => o.value === value)?.name ?? value;
  const permission = conversation?.agentMode
    ? named(conversation.agentMode, acp?.modeOptions?.options)
    : conversation?.permissionMode === "bypass"
      ? "Bypass"
      : "Ask";
  const rows: [string, string | null | undefined][] = [
    ["Agent", backend?.label ?? conversation?.backend],
    ["Model", named(conversation?.model, acp?.modelOptions?.options)],
    ["Thinking", named(conversation?.effort, acp?.effortOptions?.options)],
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

export function resolveAgent(task: TaskAgentSettings): AgentDefaults {
  return {
    backendId: task.modelBackendId ?? null,
    model: task.model ?? null,
    thinking: task.thinking ?? null,
    agentMode: task.agentMode ?? null,
    permissionMode: task.permissionMode ?? null,
  };
}
