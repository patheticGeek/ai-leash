// The agent, model, effort and permission a task's thread runs with: what
// to start it with (the start dialog), its saved overrides (the task window)
// and what it runs with once started. The choices are the app's: it knows
// the agents, their models and what Settings falls back to.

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
import EffortPickerPopover from "../composer/EffortPickerPopover";
import ModelPickerPopover, {
  type PickerDefault,
  type PickerOption,
} from "../composer/ModelPickerPopover";
import PermissionModePopover from "../composer/PermissionModePopover";
import type { PermissionModeOption } from "../composer/permissionModes";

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

// Stands for "unset: fall back to `unsetLabel`" as a real option, so the
// fallback shows by name instead of as an empty placeholder.
const UNSET = "unset";

// One thing to pick, or to leave to what it falls back to (null).
export interface AgentChoice {
  value: string | null | undefined;
  options: { value: string; name: string }[];
  // What unset means ("Default", "Agent default").
  unsetLabel: string;
  isDisabled?: boolean;
  onChange: (value: string | null) => void;
}

// A model typed by hand, for a provider that lists none.
export interface AgentModelText {
  text: string;
  placeholder: string;
  onTextChange: (text: string) => void;
}

function ChoiceSelect({
  label,
  icon,
  choice,
}: {
  label: string;
  icon: LucideIcon;
  choice: AgentChoice;
}) {
  return (
    <Selector
      label={label}
      isLabelHidden
      variant="ghost"
      size="sm"
      startIcon={icon}
      value={choice.value ?? UNSET}
      onChange={(v) => choice.onChange(v === UNSET ? null : v)}
      isDisabled={choice.isDisabled}
      options={[
        { value: UNSET, label: choice.unsetLabel },
        ...(choice.options.length > 0 ? [{ type: "divider" as const }] : []),
        ...choice.options.map((o) => ({ value: o.value, label: o.name })),
      ]}
    />
  );
}

export interface StartAgentFieldsProps {
  agent: AgentChoice;
  model: AgentChoice | AgentModelText;
  effort: AgentChoice;
  permission: AgentChoice;
}

// What to start a task with (`StartTaskDialog`).
export function StartAgentFields({
  agent,
  model,
  effort,
  permission,
}: StartAgentFieldsProps) {
  return (
    <MetadataList>
      <MetadataListItem label="Agent">
        <ChoiceSelect label="Agent" icon={Cpu} choice={agent} />
      </MetadataListItem>
      <MetadataListItem label="Model">
        {"text" in model ? (
          <TextInput
            label="Model"
            isLabelHidden
            size="sm"
            width="100%"
            value={model.text}
            onChange={model.onTextChange}
            placeholder={model.placeholder}
          />
        ) : (
          <ChoiceSelect label="Model" icon={Sparkles} choice={model} />
        )}
      </MetadataListItem>
      <MetadataListItem label="Effort">
        <ChoiceSelect label="Effort" icon={Lightbulb} choice={effort} />
      </MetadataListItem>
      <MetadataListItem label="Permission">
        <ChoiceSelect
          label="Permission"
          icon={ShieldCheck}
          choice={permission}
        />
      </MetadataListItem>
    </MetadataList>
  );
}

export interface TaskAgentFieldsProps {
  model: {
    options: PickerOption[];
    // "Settings default", and what it resolves to.
    defaultOption: PickerDefault;
    activeKey: string;
    label: string;
    onSelect: (key: string) => void;
  };
  effort: {
    options: { value: string; name: string }[];
    value: string;
    onSelect: (value: string) => void;
  };
  permission: {
    options: PermissionModeOption[];
    value: string;
    // Full access: the trigger shows a warning.
    isWarning: boolean;
    onSelect: (value: string) => void;
  };
}

// A task's saved overrides, in the same label | value rows as a started
// task's `TaskAgentSummary` and the rail's Checkout. The pickers are the
// composer's ghost buttons: each sized to its content (not stretched, which
// centred some and not others), pulled back by the button's own padding so
// its icon lines up with the other rows' values.
export function TaskAgentFields({
  model,
  effort,
  permission,
}: TaskAgentFieldsProps) {
  const [isModelOpen, setIsModelOpen] = useState(false);
  const [isPermissionOpen, setIsPermissionOpen] = useState(false);
  return (
    <MetadataList>
      <PickerRow label="Model">
        <ModelPickerPopover
          options={model.options}
          defaultOption={model.defaultOption}
          activeKey={model.activeKey}
          triggerLabel={model.label}
          open={isModelOpen}
          onOpenChange={setIsModelOpen}
          onSelect={(key) => {
            model.onSelect(key);
            setIsModelOpen(false);
          }}
        />
      </PickerRow>
      <PickerRow label="Effort">
        <EffortPickerPopover {...effort} />
      </PickerRow>
      <PickerRow label="Permission">
        <PermissionModePopover
          options={permission.options}
          value={permission.value}
          warn={permission.isWarning}
          open={isPermissionOpen}
          onOpenChange={setIsPermissionOpen}
          onSelect={(value) => {
            permission.onSelect(value);
            setIsPermissionOpen(false);
          }}
        />
      </PickerRow>
    </MetadataList>
  );
}

function PickerRow({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <MetadataListItem label={label}>
      <HStack xstyle={styles.picker}>{children}</HStack>
    </MetadataListItem>
  );
}

// What a started task's thread runs with, by name; unset is the agent's own
// default.
export interface TaskThreadAgent {
  agent: string | null | undefined;
  model: string | null | undefined;
  effort: string | null | undefined;
  permission: string | null | undefined;
}

// `TaskThreadAgent` as plain values in the same rows, since the agent is the
// thread's to change from here on.
export function TaskAgentSummary({ agent }: { agent: TaskThreadAgent }) {
  const rows: [string, string | null | undefined][] = [
    ["Agent", agent.agent],
    ["Model", agent.model],
    ["Effort", agent.effort],
    ["Permission", agent.permission],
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
