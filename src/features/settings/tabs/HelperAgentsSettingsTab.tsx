// Helper agents: the profiles `spawn_sub_agent` can run a task as
// (`agent_profiles.rs`). Three cards, in precedence order: this project's
// (checked into `.ai-leash/agents/`, read-only here), the user's global ones
// (create, edit, delete), and the built-ins (read-only; "Customize" starts a
// global copy that overrides it). A row whose name another source replaces
// says so with a small Token. New and Edit swap the panel for a form, like
// the Agents panel's.

import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { MoreMenu } from "@astryxdesign/core/MoreMenu";
import { Selector } from "@astryxdesign/core/Selector";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Token } from "@astryxdesign/core/Token";
import {
  Bot,
  Box,
  Brain,
  FileText,
  ShieldCheck,
  SquareTerminal,
  Tag,
  ToggleLeft,
  Wrench,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import {
  deleteGlobalAgentProfile,
  saveGlobalAgentProfile,
  useAgentProfiles,
} from "../../../data/agentProfiles";
import { useBackends } from "../../../data/backends";
import { isEdited } from "../../../hooks/useDiscardGuard";
import type { AgentProfile, AgentProfileInput } from "../../../lib/tauriApi";
import { useAppStore } from "../../../store";
import { CONTROL_WIDTH, SettingsCard, SettingsRow } from "../SettingsCard";

type Form = {
  name: string;
  description: string;
  instructions: string;
  agent: string;
  model: string;
  effort: string;
  mode: string;
  permission: string;
  allow: string;
  deny: string;
};

const EMPTY_FORM: Form = {
  name: "",
  description: "",
  instructions: "",
  agent: "",
  model: "",
  effort: "",
  mode: "",
  permission: "inherit",
  allow: "",
  deny: "",
};

// The Selector's value for "no agent named": the sub-agent default.
const DEFAULT_AGENT = "default";

function toForm(p: AgentProfile): Form {
  return {
    name: p.name,
    description: p.description,
    instructions: p.instructions,
    agent: p.agent ?? "",
    model: p.model ?? "",
    effort: p.effort ?? "",
    mode: p.mode ?? "",
    permission: p.permission ?? "inherit",
    allow: p.tools.allow.join(", "),
    deny: p.tools.deny.join(", "),
  };
}

function list(value: string): string[] {
  return value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function fromForm(form: Form): AgentProfileInput {
  const opt = (v: string) => v.trim() || null;
  return {
    name: form.name.trim().toLowerCase(),
    description: form.description.trim(),
    instructions: form.instructions.trim(),
    agent: opt(form.agent),
    model: opt(form.model),
    effort: opt(form.effort),
    mode: opt(form.mode),
    permission:
      form.permission === "ask" || form.permission === "bypass"
        ? form.permission
        : null,
    tools: { allow: list(form.allow), deny: list(form.deny) },
  };
}

/** What a profile runs on and may use, as one muted line. */
function summary(p: AgentProfile): string {
  const parts = [p.description];
  const runsOn = [p.agent, p.model, p.mode && `${p.mode} mode`]
    .filter(Boolean)
    .join(" · ");
  if (runsOn) parts.push(`Runs on ${runsOn}`);
  if (p.tools.allow.length > 0) parts.push(`Only ${p.tools.allow.join(", ")}`);
  if (p.tools.deny.length > 0) parts.push(`No ${p.tools.deny.join(", ")}`);
  return parts.join(" · ");
}

/** One field of the New / Edit form, as a settings row (not a setting of its
 * own, so not in the search catalog — same as the Agents panel's form). */
function FieldRow(props: Parameters<typeof SettingsRow>[0]) {
  return <SettingsRow {...props} />;
}

/** A card's empty state, inside the card. */
function EmptyRow({ children }: { children: ReactNode }) {
  return (
    <VStack padding={4}>
      <Text type="supporting" color="secondary">
        {children}
      </Text>
    </VStack>
  );
}

// The list, or the form (New — `previous: null` — or Edit).
type View = { step: "list" } | { step: "form"; previous: string | null };

export default function HelperAgentsSettingsTab({
  onDirtyChange,
}: {
  // Whether the form holds input that Save hasn't stored.
  onDirtyChange: (dirty: boolean) => void;
}) {
  const projectRoot = useAppStore((s) => s.projectRoot);
  const {
    view: profiles,
    isLoading,
    error,
    refetch,
  } = useAgentProfiles(projectRoot);
  const acpAgents = useBackends().filter((b) => b.kind === "acp");

  const [view, setView] = useState<View>({ step: "list" });
  const [form, setForm] = useState<Form>(EMPTY_FORM);
  const [formStart, setFormStart] = useState<Form | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const dirty = view.step === "form" && isEdited(formStart, form);
  // biome-ignore lint/correctness/useExhaustiveDependencies: onDirtyChange is a state setter
  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: on unmount only
  useEffect(() => () => onDirtyChange(false), []);

  function openForm(start: Form, previous: string | null) {
    setSaveError(null);
    setForm(start);
    setFormStart(start);
    setView({ step: "form", previous });
  }

  async function save() {
    if (view.step !== "form" || saving) return;
    if (!form.name.trim() || !form.description.trim()) {
      setSaveError("A helper needs a name and a description.");
      return;
    }
    setSaving(true);
    try {
      await saveGlobalAgentProfile(fromForm(form), view.previous);
      setView({ step: "list" });
    } catch (e) {
      setSaveError(String(e));
    }
    setSaving(false);
  }

  if (view.step === "form") {
    const set = (patch: Partial<Form>) => setForm({ ...form, ...patch });
    const input = (
      label: string,
      key: keyof Form,
      placeholder: string,
    ): ReactNode => (
      <TextInput
        label={label}
        isLabelHidden
        size="sm"
        width="100%"
        value={form[key]}
        onChange={(value) => set({ [key]: value })}
        placeholder={placeholder}
        hasSpellCheck={false}
        autoComplete="off"
      />
    );
    // A profile may name an agent that isn't configured here (shared from
    // elsewhere); keep it selectable rather than dropping it.
    const agentOptions = [
      { value: DEFAULT_AGENT, label: "Sub-agent default" },
      ...acpAgents.map((a) => ({ value: a.label, label: a.label })),
      ...(form.agent &&
      !acpAgents.some(
        (a) =>
          a.label.toLowerCase() === form.agent.toLowerCase() ||
          a.id === form.agent,
      )
        ? [{ value: form.agent, label: `${form.agent} (not set up)` }]
        : []),
    ];
    return (
      <VStack gap={5}>
        <SettingsCard title={view.previous ? "Edit helper" : "New helper"}>
          <FieldRow
            title="Name"
            icon={Tag}
            description="Lowercase letters, digits, - and _. The agent passes it as spawn_sub_agent's profile."
            detail={input("Name", "name", "security-reviewer")}
          />
          <FieldRow
            title="Description"
            icon={FileText}
            description="One line the agent reads to decide when to use this helper."
            detail={input(
              "Description",
              "description",
              "Reviews a change for security problems; read-only.",
            )}
          />
          <FieldRow
            title="Instructions"
            icon={Bot}
            description="Folded into the helper's own guidance. Markdown works."
            detail={
              <TextArea
                label="Instructions"
                isLabelHidden
                rows={10}
                value={form.instructions}
                onChange={(instructions) => set({ instructions })}
                placeholder="How this helper works and what its result should contain."
              />
            }
          />
        </SettingsCard>
        <SettingsCard title="Runs on">
          <FieldRow
            title="Agent"
            icon={SquareTerminal}
            description="An external agent, or the sub-agent default from Chat settings."
            control={
              <Selector
                label="Agent"
                isLabelHidden
                size="sm"
                width={CONTROL_WIDTH}
                value={form.agent || DEFAULT_AGENT}
                onChange={(v) =>
                  set({ agent: !v || v === DEFAULT_AGENT ? "" : v })
                }
                options={agentOptions}
              />
            }
          />
          <FieldRow
            title="Model"
            icon={Box}
            description="That agent's model id. Blank uses its default."
            control={input("Model", "model", "e.g. opus")}
          />
          <FieldRow
            title="Thinking"
            icon={Brain}
            description="low, medium or high natively; an external agent's own levels otherwise."
            control={input("Thinking", "effort", "Default")}
          />
          <FieldRow
            title="Mode"
            icon={ToggleLeft}
            description="An external agent's session mode, such as plan. Ignored by built-in providers."
            control={input("Mode", "mode", "Default")}
          />
          <FieldRow
            title="Permission"
            icon={ShieldCheck}
            description="Inherit follows the chat that spawns it."
            control={
              <Selector
                label="Permission"
                isLabelHidden
                size="sm"
                width={CONTROL_WIDTH}
                value={form.permission}
                onChange={(v) => v && set({ permission: v })}
                options={[
                  { value: "inherit", label: "Inherit" },
                  { value: "ask", label: "Ask" },
                  { value: "bypass", label: "Bypass" },
                ]}
              />
            }
          />
        </SettingsCard>
        <SettingsCard title="Tools">
          <FieldRow
            title="Allowed tools"
            icon={Wrench}
            description="Comma-separated tool names or groups: read, edit, execute. Blank allows every tool."
            detail={input("Allowed tools", "allow", "read")}
          />
          <FieldRow
            title="Disallowed tools"
            icon={Wrench}
            description="Always refused, even if allowed above."
            detail={input("Disallowed tools", "deny", "edit, shell")}
          />
        </SettingsCard>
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
            onClick={() => void save()}
          />
        </HStack>
      </VStack>
    );
  }

  if (isLoading) {
    return (
      <VStack gap={3}>
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} height={64} index={i} />
        ))}
      </VStack>
    );
  }
  if (error || !profiles) {
    return (
      <Banner
        status="error"
        title="Couldn't load helper profiles"
        description={String(error ?? "No answer from the app.")}
        endContent={
          <Button
            variant="secondary"
            size="sm"
            label="Try again"
            onClick={() => void refetch()}
          />
        }
      />
    );
  }

  // Which source wins for a name (`effective`), so a replaced row can say so.
  const winner = (name: string) =>
    profiles.effective.find((p) => p.name === name)?.source;
  const overridden = (p: AgentProfile) =>
    winner(p.name) !== p.source ? (
      <Token size="sm" label="Overridden" />
    ) : undefined;

  const globalRow = (p: AgentProfile) => (
    <SettingsRow
      key={p.name}
      title={p.name}
      titleAccessory={overridden(p)}
      icon={Bot}
      description={summary(p)}
      control={
        <MoreMenu
          size="sm"
          label={`${p.name} options`}
          items={[
            { label: "Edit", onClick: () => openForm(toForm(p), p.name) },
            { type: "divider" as const },
            {
              label: "Delete",
              variant: "destructive" as const,
              onClick: () => void deleteGlobalAgentProfile(p.name),
            },
          ]}
        />
      }
    />
  );
  const readOnlyRow = (p: AgentProfile) => (
    <SettingsRow
      key={p.name}
      title={p.name}
      titleAccessory={overridden(p)}
      icon={Bot}
      description={summary(p)}
      control={
        p.source === "builtIn" &&
        !profiles.global.some((g) => g.name === p.name) ? (
          <MoreMenu
            size="sm"
            label={`${p.name} options`}
            items={[
              {
                label: "Customize",
                // A new global file of the same name, which overrides it.
                onClick: () => openForm(toForm(p), null),
              },
            ]}
          />
        ) : undefined
      }
    />
  );

  return (
    <VStack gap={5}>
      <Text type="supporting" color="secondary">
        The agent can hand a piece of work to one of these helpers with
        spawn_sub_agent; it picks one by its description. A project's helpers
        replace your own of the same name, and yours replace the built-ins.
      </Text>
      {profiles.errors.length > 0 && (
        <Banner
          status="warning"
          title="Some helper files couldn't be read"
          description={profiles.errors
            .map((e) => `${e.path}: ${e.message}`)
            .join("\n")}
        />
      )}
      {projectRoot && (
        <SettingsCard title="This project's helpers">
          {profiles.project.length > 0 ? (
            profiles.project.map(readOnlyRow)
          ) : (
            <EmptyRow>
              None yet. Add a Markdown file with frontmatter under
              .ai-leash/agents/ in the project to share a helper with everyone
              working on it.
            </EmptyRow>
          )}
        </SettingsCard>
      )}
      <SettingsCard title="Your helpers">
        {profiles.global.length > 0 ? (
          profiles.global.map(globalRow)
        ) : (
          <EmptyRow>
            None yet. Helpers you add here are available in every project;
            they're saved as Markdown files in {profiles.globalDir}.
          </EmptyRow>
        )}
      </SettingsCard>
      <SettingsCard title="Built-in">
        {profiles.builtin.map(readOnlyRow)}
      </SettingsCard>
      <HStack justify="end">
        <Button
          variant="primary"
          label="New helper"
          onClick={() => openForm(EMPTY_FORM, null)}
        />
      </HStack>
    </VStack>
  );
}
