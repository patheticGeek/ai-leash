// Agents: every configured backend as a settings row — the built-in agents
// (Claude Code, GitHub Copilot) in one card, other external ACP agents in
// another, the model providers (Ollama, OpenAI-compatible) in a third. Each
// row has an on/off Switch and a MoreMenu (Edit, and Delete for all but the
// built-in agents, which can only be turned off). A built-in agent that
// can't run here (its CLI or Node.js missing) is greyed out, its switch off
// and disabled, with what to install in place of its description. Left of the switch, the agent
// new threads start on carries a "Default" Token and every other usable one a
// "Make default" button. Under the list sit the Default
// backend and the per-thread-type defaults. A row of buttons adds one of each
// kind; Add and Edit swap the panel for that kind's form, and adding an ACP
// agent also offers the agent CLIs found on this computer. Which loop a
// backend runs on is otherwise not shown — to the user each is "an agent",
// the same framing the thread bar's picker uses.

import type { BackendConfig, NativeSettings } from "@ai-leash/core/types";
import { type BuiltinAgentInfo, isUsable } from "@ai-leash/core/workspace";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import type { IconType } from "@astryxdesign/core/Icon";
import { MoreMenu } from "@astryxdesign/core/MoreMenu";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Switch } from "@astryxdesign/core/Switch";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Token } from "@astryxdesign/core/Token";
import {
  Box,
  Cloud,
  KeyRound,
  Link,
  Package,
  Server,
  SlidersHorizontal,
  SquareTerminal,
  Tag,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { isEdited } from "../primitives/useDiscardGuard";
import {
  AddAgentButtons,
  type AddKind,
  AgentSetup,
  type SetupCli,
} from "./AgentSetup";
import { SettingsCard, SettingsRow } from "./SettingsCard";
import { SplitColumns } from "./SplitColumns";

type Kind = AddKind;

const KIND_META: Record<Kind, { icon: IconType; label: string; hint: string }> =
  {
    acp: {
      icon: SquareTerminal,
      label: "ACP agent",
      hint: "An external agent over the Agent Client Protocol",
    },
    ollama: {
      icon: Server,
      label: "Ollama",
      hint: "A local or remote Ollama server",
    },
    openAiCompatible: {
      icon: Cloud,
      label: "OpenAI-compatible API",
      hint: "Any chat-completions-compatible endpoint",
    },
  };

const newOllamaForm = { label: "Local Ollama", host: "localhost:11434" };
const emptyOpenAiForm = { label: "", baseUrl: "", apiKey: "", model: "" };
const emptyAcpForm = { label: "", launchCommand: "" };
const defaultNativeForm = {
  iterationLimit: "100",
  contextSize: "",
  maxOutputTokens: "",
  temperature: "",
};

function nativeForm(settings?: NativeSettings) {
  return {
    iterationLimit: String(settings?.iterationLimit ?? 100),
    contextSize: settings?.contextSize?.toString() ?? "",
    maxOutputTokens: settings?.maxOutputTokens?.toString() ?? "",
    temperature: settings?.temperature?.toString() ?? "",
  };
}

function parseNativeForm(
  form: typeof defaultNativeForm,
): NativeSettings | null {
  const integer = (value: string) =>
    /^\d+$/.test(value) &&
    Number.isSafeInteger(Number(value)) &&
    Number(value) > 0 &&
    Number(value) <= 2147483647;
  const iterationLimit = Number(form.iterationLimit);
  if (!integer(form.iterationLimit) || iterationLimit > 10000) return null;
  if (
    (form.contextSize && !integer(form.contextSize)) ||
    (form.maxOutputTokens && !integer(form.maxOutputTokens))
  )
    return null;
  if (
    form.temperature &&
    (!/^(?:\d+\.?\d*|\.\d+)$/.test(form.temperature) ||
      Number(form.temperature) > 2)
  )
    return null;
  return {
    iterationLimit,
    contextSize: form.contextSize ? Number(form.contextSize) : null,
    maxOutputTokens: form.maxOutputTokens ? Number(form.maxOutputTokens) : null,
    temperature: form.temperature ? Number(form.temperature) : null,
  };
}

// The list, or one kind's form (Add — `id: null` — or Edit).
type View = { step: "list" } | { step: "form"; kind: Kind; id: string | null };

function subtitle(
  config: BackendConfig,
  builtin: BuiltinAgentInfo | undefined,
): string {
  const where =
    config.kind === "ollama"
      ? config.host || "localhost:11434"
      : config.kind === "acp"
        ? builtin && config.launchCommand === builtin.adapter
          ? builtin.adapterName
          : config.launchCommand
        : config.baseUrl;
  const what = config.unavailable ?? where;
  return config.enabled ? what : `${what} · turned off`;
}

/** One field of an Add / Edit form, as a settings row: a text input
 * full-width under its description (`input`), a switch in the row's
 * control column beside it (`control`). */
function FieldRow({
  title,
  description,
  icon,
  input,
  control,
}: {
  title: string;
  description?: ReactNode;
  icon: IconType;
  input?: ReactNode;
  control?: ReactNode;
}) {
  return (
    <SettingsRow
      title={title}
      description={description}
      icon={icon}
      detail={input}
      control={control}
    />
  );
}

export interface AgentsSettingsProps {
  backends: BackendConfig[];
  /** The backend new threads start on. */
  defaultId: string;
  onMakeDefault: (id: string) => void;
  /** Adds or replaces a backend; rejects with the message to show. */
  onSave: (config: BackendConfig) => Promise<void>;
  onDelete: (id: string) => void;
  /** The built-in agents, by registry id. */
  builtins: readonly BuiltinAgentInfo[];
  /** Why the system keychain refused a key, once it has. */
  keyStorageError: string | null;
  /** The agent CLIs found on this computer. */
  clis: SetupCli[];
  onAddCli: (cli: SetupCli) => Promise<void>;
  /** The defaults for new threads (`NewThreadsCards`), under the list. */
  threadDefaults?: ReactNode;
  // Two columns: what to add on the left (the form replaces it), what's added
  // on the right. Otherwise one column, add first.
  split?: boolean;
  // Whether the Add / Edit form holds input that Save hasn't stored.
  onDirtyChange: (dirty: boolean) => void;
}

export function AgentsSettings({
  backends,
  defaultId,
  onMakeDefault,
  onSave,
  onDelete,
  builtins: builtinAgents,
  keyStorageError,
  clis,
  onAddCli,
  threadDefaults,
  split = false,
  onDirtyChange,
}: AgentsSettingsProps) {
  const builtinAgent = (id: string) => builtinAgents.find((b) => b.id === id);

  const [view, setView] = useState<View>({ step: "list" });
  const [ollamaForm, setOllamaForm] = useState(newOllamaForm);
  const [openAiForm, setOpenAiForm] = useState(emptyOpenAiForm);
  const [acpForm, setAcpForm] = useState(emptyAcpForm);
  const [nativeOptions, setNativeOptions] = useState(defaultNativeForm);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // The form as it opened, so only a real change counts as unsaved.
  const [formStart, setFormStart] = useState<unknown>(null);

  const currentForm =
    view.step !== "form"
      ? null
      : view.kind === "ollama"
        ? ollamaForm
        : view.kind === "openAiCompatible"
          ? openAiForm
          : acpForm;
  const dirty =
    currentForm !== null &&
    isEdited(formStart, {
      form: currentForm,
      options:
        view.step === "form" && view.kind !== "acp" ? nativeOptions : null,
    });
  // biome-ignore lint/correctness/useExhaustiveDependencies: onDirtyChange is a state setter
  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: on unmount only
  useEffect(() => () => onDirtyChange(false), []);

  function startAdd(kind: Kind) {
    setSaveError(null);
    setNativeOptions(defaultNativeForm);
    if (kind === "ollama") setOllamaForm(newOllamaForm);
    if (kind === "openAiCompatible") setOpenAiForm(emptyOpenAiForm);
    if (kind === "acp") setAcpForm(emptyAcpForm);
    setFormStart({
      form:
        kind === "ollama"
          ? newOllamaForm
          : kind === "openAiCompatible"
            ? emptyOpenAiForm
            : emptyAcpForm,
      options: kind === "acp" ? null : defaultNativeForm,
    });
    setView({ step: "form", kind, id: null });
  }

  function startEdit(config: BackendConfig) {
    setSaveError(null);
    const options = nativeForm(config.nativeSettings);
    setNativeOptions(options);
    if (config.kind === "ollama") {
      const form = { label: config.label, host: config.host };
      setOllamaForm(form);
      setFormStart({ form, options });
    } else if (config.kind === "openAiCompatible") {
      const form = {
        label: config.label,
        baseUrl: config.baseUrl,
        // Never comes back from Rust — blank keeps the saved one.
        apiKey: "",
        model: config.model,
      };
      setOpenAiForm(form);
      setFormStart({ form, options });
    } else {
      const form = { label: config.label, launchCommand: config.launchCommand };
      setAcpForm(form);
      setFormStart({ form, options: null });
    }
    setView({ step: "form", kind: config.kind, id: config.id });
  }

  async function saveForm() {
    if (view.step !== "form" || saving) return;
    const { kind } = view;
    const settings =
      kind === "acp" ? undefined : parseNativeForm(nativeOptions);
    if (kind !== "acp" && !settings) {
      setSaveError(
        "Use an iteration limit from 1 to 10000, positive whole token counts, and a temperature from 0 to 2.",
      );
      return;
    }
    const existing = backends.find((b) => b.id === view.id);
    const base = {
      id: view.id ?? crypto.randomUUID(),
      enabled: existing?.enabled ?? true,
    };
    let config: BackendConfig;
    if (kind === "ollama") {
      if (!ollamaForm.label.trim() || !ollamaForm.host.trim()) return;
      config = {
        ...base,
        kind: "ollama",
        label: ollamaForm.label.trim(),
        host: ollamaForm.host.trim(),
        model: existing?.kind === "ollama" ? existing.model : "",
        nativeSettings: settings ?? undefined,
      };
    } else if (kind === "openAiCompatible") {
      if (!openAiForm.label.trim() || !openAiForm.baseUrl.trim()) return;
      config = {
        ...base,
        kind: "openAiCompatible",
        label: openAiForm.label.trim(),
        baseUrl: openAiForm.baseUrl.trim(),
        apiKey: openAiForm.apiKey.trim(),
        apiKeySaved: false,
        model: openAiForm.model.trim(),
        nativeSettings: settings ?? undefined,
      };
    } else {
      if (!acpForm.label.trim() || !acpForm.launchCommand.trim()) return;
      config = {
        ...base,
        kind: "acp",
        label: acpForm.label.trim(),
        launchCommand: acpForm.launchCommand.trim(),
      };
    }
    setSaving(true);
    try {
      await onSave(config);
      setView({ step: "list" });
    } catch (error) {
      setSaveError(String(error));
    }
    setSaving(false);
  }

  const agentRow = (c: BackendConfig) => {
    const usable = isUsable(c);
    const isDefault = usable && c.id === defaultId;
    return (
      <SettingsRow
        key={c.id}
        title={c.label}
        icon={KIND_META[c.kind].icon}
        description={subtitle(c, builtinAgent(c.id))}
        isDisabled={!!c.unavailable}
        control={
          <HStack gap={2} vAlign="center">
            {isDefault ? (
              <Token size="sm" label="Default" />
            ) : (
              usable && (
                <Button
                  size="sm"
                  variant="ghost"
                  label="Make default"
                  onClick={() => onMakeDefault(c.id)}
                />
              )
            )}
            <Switch
              label={`Turn ${c.label} on`}
              isLabelHidden
              value={usable}
              isDisabled={!!c.unavailable}
              disabledMessage={c.unavailable ?? undefined}
              onChange={(enabled) => void onSave({ ...c, enabled })}
            />
            <MoreMenu
              size="sm"
              label={`${c.label} options`}
              items={[
                { label: "Edit", onClick: () => startEdit(c) },
                ...(c.builtin
                  ? []
                  : [
                      { type: "divider" as const },
                      {
                        label: "Delete",
                        variant: "destructive" as const,
                        onClick: () => onDelete(c.id),
                      },
                    ]),
              ]}
            />
          </HStack>
        }
      />
    );
  };

  const builtins = backends.filter((b) => b.builtin);
  const acp = backends.filter((b) => b.kind === "acp" && !b.builtin);
  // Ollama connections first, then OpenAI-compatible APIs.
  const providers = backends
    .filter((b) => b.kind !== "acp")
    .sort((a, b) => Number(a.kind !== "ollama") - Number(b.kind !== "ollama"));

  const addCard = (
    <AgentSetup
      clis={clis}
      onAddCli={(cli) => void onAddCli(cli)}
      onAdd={startAdd}
    />
  );
  const added =
    backends.length === 0 ? (
      <Text type="supporting" color="secondary">
        Nothing added yet.
      </Text>
    ) : (
      <VStack gap={5}>
        {builtins.length > 0 && (
          <SettingsCard title="Built-in agents">
            {builtins.map(agentRow)}
          </SettingsCard>
        )}
        {acp.length > 0 && (
          <SettingsCard title="External agents (ACP)">
            {acp.map(agentRow)}
          </SettingsCard>
        )}
        {providers.length > 0 && (
          <SettingsCard title="Native agents">
            {providers.map(agentRow)}
          </SettingsCard>
        )}
      </VStack>
    );
  const note = (
    <Text type="supporting" color="secondary">
      Each thread remembers its own agent once you pick one from the thread bar.
      A turned-off agent stays saved but is hidden from the thread bar and no
      longer checked in the background.
    </Text>
  );

  if (view.step === "form") {
    const { kind, id } = view;
    const editing = backends.find((b) => b.id === id);
    const builtin = id ? builtinAgent(id) : undefined;
    const usesAdapter =
      !!builtin && acpForm.launchCommand.trim() === builtin.adapter;
    const input = (
      label: string,
      value: string,
      onChange: (v: string) => void,
      placeholder: string,
      extra?: { type?: "password" },
    ) => (
      <TextInput
        label={label}
        isLabelHidden
        size="sm"
        width="100%"
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        hasSpellCheck={false}
        autoComplete="off"
        {...extra}
      />
    );
    let rows: ReactNode;
    if (kind === "ollama") {
      rows = [
        <FieldRow
          key="label"
          title="Name"
          icon={Tag}
          input={input(
            "Name",
            ollamaForm.label,
            (label) => setOllamaForm({ ...ollamaForm, label }),
            "Local Ollama",
          )}
        />,
        <FieldRow
          key="host"
          title="Host"
          icon={Link}
          input={input(
            "Host",
            ollamaForm.host,
            (host) => setOllamaForm({ ...ollamaForm, host }),
            "localhost:11434",
          )}
        />,
      ];
    } else if (kind === "openAiCompatible") {
      rows = [
        <FieldRow
          key="label"
          title="Name"
          icon={Tag}
          input={input(
            "Name",
            openAiForm.label,
            (label) => setOpenAiForm({ ...openAiForm, label }),
            "OpenRouter",
          )}
        />,
        <FieldRow
          key="baseUrl"
          title="Base URL"
          icon={Link}
          input={input(
            "Base URL",
            openAiForm.baseUrl,
            (baseUrl) => setOpenAiForm({ ...openAiForm, baseUrl }),
            "https://api.openai.com/v1",
          )}
        />,
        <FieldRow
          key="apiKey"
          title="API key"
          icon={KeyRound}
          description={
            keyStorageError
              ? `Couldn't use the system keychain (${keyStorageError}), so API keys are stored unencrypted in this app's settings file.`
              : "Stored in the system keychain."
          }
          input={input(
            "API key",
            openAiForm.apiKey,
            (apiKey) => setOpenAiForm({ ...openAiForm, apiKey }),
            editing?.kind === "openAiCompatible" && editing.apiKeySaved
              ? "Saved — leave blank to keep it"
              : "API key",
            { type: "password" },
          )}
        />,
        <FieldRow
          key="model"
          title="Model"
          icon={Box}
          input={input(
            "Model",
            openAiForm.model,
            (model) => setOpenAiForm({ ...openAiForm, model }),
            "gpt-4.1",
          )}
        />,
      ];
    } else {
      rows = [
        <FieldRow
          key="label"
          title="Name"
          icon={Tag}
          input={input(
            "Name",
            acpForm.label,
            (label) => setAcpForm({ ...acpForm, label }),
            "Claude Code",
          )}
        />,
        // A built-in agent runs AI Leash's adapter, or (off) the vendor's
        // own ACP server, whose command is editable.
        ...(builtin
          ? [
              <FieldRow
                key="adapter"
                title="Use AI Leash's adapter"
                icon={Package}
                description={`On: ${builtin.adapterName}, shipped with AI Leash. Off: ${builtin.optOutName} (${builtin.optOut}).`}
                control={
                  <Switch
                    label="Use AI Leash's adapter"
                    isLabelHidden
                    value={usesAdapter}
                    onChange={(on) =>
                      setAcpForm({
                        ...acpForm,
                        launchCommand: on ? builtin.adapter : builtin.optOut,
                      })
                    }
                  />
                }
              />,
            ]
          : []),
        ...(usesAdapter
          ? []
          : [
              <FieldRow
                key="launchCommand"
                title="Launch command"
                icon={SquareTerminal}
                description="Runs as an external agent process. If it advertises a model list, the thread bar shows it once a thread using it starts."
                input={input(
                  "Launch command",
                  acpForm.launchCommand,
                  (launchCommand) => setAcpForm({ ...acpForm, launchCommand }),
                  builtin?.optOut ?? "gemini --experimental-acp",
                )}
              />,
            ]),
      ];
    }
    const newClis = clis.filter((c) => !c.isAdded);
    const optionRows =
      kind === "acp" ? null : (
        <SettingsCard title="Agent and model settings">
          {(
            [
              [
                "iterationLimit",
                "Agent iteration limit",
                "Model response rounds per turn, including rounds with multiple tool calls. Default 100.",
                "e.g. 100",
              ],
              [
                "contextSize",
                "Context size",
                kind === "ollama"
                  ? "Tokens available to the model. Leave blank for Ollama's default; the model and hardware must support the requested size."
                  : "Used for the context usage indicator only; configure the actual context size on your provider. Leave blank if unknown.",
                "e.g. 1000000",
              ],
              [
                "maxOutputTokens",
                "Maximum output tokens",
                "Leave blank for the provider's default. Some models may not support this setting.",
                "e.g. 8192",
              ],
              [
                "temperature",
                "Temperature",
                "0 to 2. Leave blank for the provider's default; some models may not support this setting.",
                "e.g. 0.7",
              ],
            ] as const
          ).map(([key, title, description, placeholder]) => (
            <FieldRow
              key={key}
              title={title}
              description={description}
              icon={SlidersHorizontal}
              input={input(
                title,
                nativeOptions[key],
                (value) => setNativeOptions({ ...nativeOptions, [key]: value }),
                placeholder,
              )}
            />
          ))}
        </SettingsCard>
      );
    const formView = (
      <VStack gap={5}>
        {kind === "acp" && !id && !split && newClis.length > 0 && (
          <AgentSetup
            clis={newClis}
            onAddCli={(cli) =>
              void onAddCli(cli).then(() => setView({ step: "list" }))
            }
            onAdd={startAdd}
            withButtons={false}
          />
        )}
        <SettingsCard title={`${id ? "Edit" : "Add"} ${KIND_META[kind].label}`}>
          {rows}
        </SettingsCard>
        {optionRows}
        {saveError && (
          <Banner
            status="error"
            title="Couldn't save"
            description={saveError}
          />
        )}
        <HStack gap={2} justify="end">
          <Button
            variant="ghost"
            label="Cancel"
            isDisabled={saving}
            onClick={() => setView({ step: "list" })}
          />
          <Button
            variant="primary"
            label="Save"
            isDisabled={saving}
            onClick={() => void saveForm()}
          />
        </HStack>
      </VStack>
    );
    if (!split) return formView;
    return <SplitColumns start={formView} end={added} />;
  }

  if (split) {
    return <SplitColumns start={addCard} end={added} />;
  }
  return (
    <VStack gap={5}>
      {backends.length > 0 && added}
      <AddAgentButtons onAdd={startAdd} />
      {note}
      {threadDefaults}
    </VStack>
  );
}
