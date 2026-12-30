// Agents: every one that's set up as a settings row — the built-in agents
// (Claude Code, GitHub Copilot) in one card, other external ACP agents in
// another, the model providers (Ollama, OpenAI-compatible) in a third. Each
// row has an on/off Switch and a MoreMenu (Edit, and Delete for all but the
// built-in agents, which can only be turned off). A built-in agent that
// can't run here (its CLI or Node.js missing) is greyed out, its switch off
// and disabled, with what to install in place of its description. Left of the switch, the agent
// new threads start on carries a "Default" Token and every other usable one a
// "Make default" button. Under the list sit the default
// agent and the per-thread-type defaults. A row of buttons adds one of each
// kind; Add and Edit swap the panel for that kind's form, and adding an ACP
// agent also offers the agent CLIs found on this computer. A form's
// "Connection" row checks what's in it (`ConnectionCheck`). Which loop an
// agent runs on is otherwise not shown — to the user each is "an agent",
// the same framing the thread bar's picker uses.

import type {
  AgentCheck,
  AgentConfig,
  NativeSettings,
} from "@ai-leash/core/types";
import { isUsable } from "@ai-leash/core/workspace";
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
  KeyRound,
  Link,
  Package,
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
import { AGENT_KINDS, AGENTS_NOTE, groupAgents } from "./agentList";
import { ConnectionCheck } from "./ConnectionCheck";
import { SettingsCard, SettingsRow } from "./SettingsCard";
import { SplitColumns } from "./SplitColumns";

type Kind = AddKind;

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
    contextSize: form.contextSize ? Number(form.contextSize) : undefined,
    maxOutputTokens: form.maxOutputTokens
      ? Number(form.maxOutputTokens)
      : undefined,
    temperature: form.temperature ? Number(form.temperature) : undefined,
  };
}

// The list, or one kind's form (Add — `id: null` — or Edit).
type View = { step: "list" } | { step: "form"; kind: Kind; id: string | null };

function subtitle(agent: AgentConfig): string {
  const { builtin } = agent;
  const where =
    agent.kind === "ollama"
      ? agent.host || "localhost:11434"
      : agent.kind === "acp"
        ? builtin && agent.launchCommand === builtin.adapterCommand
          ? builtin.adapterName
          : agent.launchCommand
        : agent.baseUrl;
  const what = agent.unavailable ?? where;
  return agent.isEnabled ? what : `${what} · turned off`;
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
  agents: AgentConfig[];
  /** The agent new threads start on. */
  defaultId: string;
  onMakeDefault: (id: string) => void;
  /** Adds or replaces an agent; rejects with the message to show. Without
   * `apiKey` it keeps the one it has. */
  onSave: (agent: AgentConfig, apiKey?: string) => Promise<void>;
  /** Asks the server, or looks for the program, of an agent as its form has
   * it. */
  onCheck: (agent: AgentConfig, apiKey?: string) => Promise<AgentCheck>;
  onDelete: (id: string) => void;
  /** Why the system keychain refused a key, once it has. */
  keyStorageError?: string;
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
  agents,
  defaultId,
  onMakeDefault,
  onSave,
  onCheck,
  onDelete,
  keyStorageError,
  clis,
  onAddCli,
  threadDefaults,
  split = false,
  onDirtyChange,
}: AgentsSettingsProps) {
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
        : view.kind === "openai_compatible"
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
    if (kind === "openai_compatible") setOpenAiForm(emptyOpenAiForm);
    if (kind === "acp") setAcpForm(emptyAcpForm);
    setFormStart({
      form:
        kind === "ollama"
          ? newOllamaForm
          : kind === "openai_compatible"
            ? emptyOpenAiForm
            : emptyAcpForm,
      options: kind === "acp" ? null : defaultNativeForm,
    });
    setView({ step: "form", kind, id: null });
  }

  function startEdit(config: AgentConfig) {
    setSaveError(null);
    const options = nativeForm(config.nativeSettings);
    setNativeOptions(options);
    if (config.kind === "ollama") {
      const form = { label: config.name, host: config.host };
      setOllamaForm(form);
      setFormStart({ form, options });
    } else if (config.kind === "openai_compatible") {
      const form = {
        label: config.name,
        baseUrl: config.baseUrl,
        // Never comes back from the host — blank keeps the saved one.
        apiKey: "",
        model: config.model ?? "",
      };
      setOpenAiForm(form);
      setFormStart({ form, options });
    } else {
      const form = { label: config.name, launchCommand: config.launchCommand };
      setAcpForm(form);
      setFormStart({ form, options: null });
    }
    setView({ step: "form", kind: config.kind, id: config.id });
  }

  // What the open form has as an agent. Null while something it needs is
  // empty.
  function formAgent(
    kind: Kind,
    id: string | null,
    settings: NativeSettings | null | undefined,
  ): { config: AgentConfig; apiKey?: string } | null {
    const existing = agents.find((a) => a.id === id);
    const base = {
      id: id ?? crypto.randomUUID(),
      isEnabled: existing?.isEnabled ?? true,
    };
    if (kind === "ollama") {
      if (!ollamaForm.label.trim() || !ollamaForm.host.trim()) return null;
      return {
        config: {
          ...base,
          kind: "ollama",
          name: ollamaForm.label.trim(),
          host: ollamaForm.host.trim(),
          model: existing?.kind === "ollama" ? existing.model : undefined,
          nativeSettings: settings ?? undefined,
        },
      };
    }
    if (kind === "openai_compatible") {
      if (!openAiForm.label.trim() || !openAiForm.baseUrl.trim()) return null;
      return {
        config: {
          ...base,
          kind: "openai_compatible",
          name: openAiForm.label.trim(),
          baseUrl: openAiForm.baseUrl.trim(),
          model: openAiForm.model.trim() || undefined,
          nativeSettings: settings ?? undefined,
        },
        apiKey: openAiForm.apiKey.trim() || undefined,
      };
    }
    if (!acpForm.label.trim() || !acpForm.launchCommand.trim()) return null;
    return {
      config: {
        ...base,
        kind: "acp",
        name: acpForm.label.trim(),
        launchCommand: acpForm.launchCommand.trim(),
      },
    };
  }

  async function saveForm() {
    if (view.step !== "form" || saving) return;
    const { kind, id } = view;
    const settings =
      kind === "acp" ? undefined : parseNativeForm(nativeOptions);
    if (kind !== "acp" && !settings) {
      setSaveError(
        "Use an iteration limit from 1 to 10000, positive whole token counts, and a temperature from 0 to 2.",
      );
      return;
    }
    const agent = formAgent(kind, id, settings);
    if (!agent) return;
    setSaving(true);
    try {
      await onSave(agent.config, agent.apiKey);
      setView({ step: "list" });
    } catch (error) {
      setSaveError(String(error));
    }
    setSaving(false);
  }

  const agentRow = (c: AgentConfig) => {
    const usable = isUsable(c);
    const isDefault = usable && c.id === defaultId;
    return (
      <SettingsRow
        key={c.id}
        title={c.name}
        icon={AGENT_KINDS[c.kind].icon}
        description={subtitle(c)}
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
              label={`Turn ${c.name} on`}
              isLabelHidden
              value={usable}
              isDisabled={!!c.unavailable}
              disabledMessage={c.unavailable}
              onChange={(isEnabled) => void onSave({ ...c, isEnabled })}
            />
            <MoreMenu
              size="sm"
              label={`${c.name} options`}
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

  const addCard = (
    <AgentSetup
      clis={clis}
      onAddCli={(cli) => void onAddCli(cli)}
      onAdd={startAdd}
    />
  );
  const added =
    agents.length === 0 ? (
      <Text type="supporting" color="secondary">
        Nothing added yet.
      </Text>
    ) : (
      <VStack gap={5}>
        {groupAgents(agents, (a) => !!a.builtin).map((group) => (
          <SettingsCard key={group.title} title={group.title}>
            {group.agents.map(agentRow)}
          </SettingsCard>
        ))}
      </VStack>
    );
  const note = (
    <Text type="supporting" color="secondary">
      {AGENTS_NOTE}
    </Text>
  );

  if (view.step === "form") {
    const { kind, id } = view;
    const editing = agents.find((a) => a.id === id);
    const builtin = editing?.builtin;
    const usesAdapter =
      !!builtin && acpForm.launchCommand.trim() === builtin.adapterCommand;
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
    } else if (kind === "openai_compatible") {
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
            editing?.kind === "openai_compatible" && editing.hasApiKey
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
                description={`On: ${builtin.adapterName}, shipped with AI Leash. Off: ${builtin.vendorName} (${builtin.vendorCommand}).`}
                control={
                  <Switch
                    label="Use AI Leash's adapter"
                    isLabelHidden
                    value={usesAdapter}
                    onChange={(on) =>
                      setAcpForm({
                        ...acpForm,
                        launchCommand: on
                          ? builtin.adapterCommand
                          : builtin.vendorCommand,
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
                  builtin?.vendorCommand ?? "agy acp",
                )}
              />,
            ]),
      ];
    }
    const newClis = clis.filter((c) => !c.isAdded);
    // Native settings have no say in whether it answers.
    const checkable = formAgent(kind, id, undefined);
    const check = (
      <ConnectionCheck
        // What was found is of what was in the form then.
        key={JSON.stringify([kind, currentForm])}
        isDisabled={!checkable}
        onCheck={async () => {
          if (!checkable) throw new Error("Fill in the form first.");
          return onCheck(checkable.config, checkable.apiKey);
        }}
        row={({ title, icon, description, control }) => (
          <SettingsRow
            title={title}
            icon={icon}
            description={description}
            control={control}
          />
        )}
      />
    );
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
        <SettingsCard
          title={`${id ? "Edit" : "Add"} ${AGENT_KINDS[kind].label}`}
        >
          {rows}
          {check}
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
      {agents.length > 0 && added}
      <AddAgentButtons onAdd={startAdd} />
      {note}
      {threadDefaults}
    </VStack>
  );
}
