import type {
  Agent,
  HostPreferences,
  ListedAgent,
  ThreadPickPatch,
} from "@ai-leash/core/types";
import type { ThreadDefaultKind } from "@ai-leash/core/workspace";
import { Token } from "@astryxdesign/core/Token";
import { Bot, Sparkles } from "lucide-react";
import { PanelErrorState, PanelSkeletonRows } from "../panels/PanelStates";
import { AGENT_KINDS, AGENTS_NOTE, groupAgents } from "../settings/agentList";
import { DEFAULT_AGENT_DESCRIPTION } from "../settings/NewThreadsCards";
import { panelConfig, THREAD_DEFAULT_ROLES } from "../settings/settingsCatalog";
import { ComputerPageFrame } from "./ComputerPageFrame";
import { type ComputerPageProps, canChange } from "./computerPages";
import { isUsableListed } from "./listedAgents";
import {
  PhoneDivider,
  PhoneNote,
  PhoneRows,
  PhoneSection,
  RadioRows,
} from "./PhoneRows";
import { type OnSheetChange, PhoneSheet } from "./PhoneSheet";
import type { SettingsSheet } from "./settingsSheets";
import { ThreadDefaultSheet } from "./ThreadDefaultSheet";
import { threadDefaultValues } from "./threadDefaultValues";

export type ThreadDefaults = Pick<HostPreferences, ThreadDefaultKind>;

const iconOf = ({ kind }: ListedAgent) =>
  kind === "unknown" ? Bot : AGENT_KINDS[kind].icon;

// What the desktop's row says under a name, without where the agent is.
const stateOf = ({ unavailable, isTurnedOff }: ListedAgent) =>
  [unavailable, isTurnedOff && "Turned off"].filter(Boolean).join(" · ") ||
  undefined;

export interface ComputerAgentsScreenProps extends ComputerPageProps {
  // Every agent that's set up. Null until the computer has said.
  agents: readonly ListedAgent[] | null;
  agentsError: string | null;
  onRetryAgents: () => void;
  // Those that are turned on, with what each offers.
  offered: readonly Agent[];
  defaultAgent?: string;
  // Null until the computer has said.
  threadDefaults: ThreadDefaults | null;
  onOpenAgent: (id: string) => void;
  onMakeDefault: (id: string) => void;
  onThreadDefaultChange: (
    kind: ThreadDefaultKind,
    patch: ThreadPickPatch,
  ) => void;
  sheet: SettingsSheet | null;
  onSheetChange: OnSheetChange<SettingsSheet>;
}

// Settings > Agents of a computer: its agents, which one new threads start on,
// and what each kind of thread starts with. How an agent is set up stays with
// the computer.
export function ComputerAgentsScreen({
  agents,
  agentsError,
  onRetryAgents,
  offered,
  defaultAgent,
  threadDefaults,
  onOpenAgent,
  onMakeDefault,
  onThreadDefaultChange,
  sheet,
  onSheetChange,
  ...page
}: ComputerAgentsScreenProps) {
  const { label, description } = panelConfig("agents");
  const isOn = canChange(page);
  const usable = (agents ?? []).filter(isUsableListed);
  const chosen = usable.find((a) => a.id === defaultAgent);
  const answering = { offered, defaultAgent: chosen };
  const isLoading = offered.some((a) => a.isLoading);
  return (
    <ComputerPageFrame {...page} title={label} description={description}>
      {agents === null ? (
        agentsError ? (
          <PanelErrorState
            title="Couldn't load the agents"
            error={agentsError}
            onRetry={onRetryAgents}
          />
        ) : (
          <PanelSkeletonRows />
        )
      ) : (
        <>
          {groupAgents(agents, (a) => !!a.isBuiltin).map((group) => (
            <PhoneSection key={group.title} title={group.title}>
              <PhoneRows
                label={group.title}
                rows={group.agents.map((agent) => ({
                  id: agent.id,
                  label: agent.name,
                  description: stateOf(agent),
                  icon: iconOf(agent),
                  endContent: agent.id === chosen?.id && (
                    <Token size="sm" label="Default" />
                  ),
                  hasChevron: true,
                }))}
                onActivate={onOpenAgent}
              />
            </PhoneSection>
          ))}
          {agents.length === 0 && <PhoneNote>Nothing added yet.</PhoneNote>}
          <PhoneNote>{AGENTS_NOTE}</PhoneNote>
          <PhoneDivider />
          <PhoneSection title="New threads">
            <PhoneRows
              label="New threads"
              rows={[
                {
                  id: "default-agent",
                  label: "Default agent",
                  description: chosen?.name ?? "Add an agent first",
                  icon: Bot,
                  hasChevron: isOn,
                  isDisabled: !isOn,
                },
              ]}
              onActivate={() => onSheetChange("default-agent")}
            />
          </PhoneSection>
          {threadDefaults && (
            <PhoneSection title="Default model, effort and permission level">
              <PhoneRows
                label="Default model, effort and permission level"
                rows={THREAD_DEFAULT_ROLES.map(({ kind, title }) => {
                  const { model, effort, permission } = threadDefaultValues(
                    threadDefaults[kind],
                    answering,
                  );
                  const values = isLoading
                    ? "Loading models…"
                    : [model, effort, permission].filter(Boolean).join(" · ");
                  return {
                    id: kind,
                    label: `${title}: ${values}`,
                    title,
                    description: values,
                    descriptionLines: 1,
                    icon: Sparkles,
                    hasChevron: isOn,
                    isDisabled: !isOn || isLoading,
                  };
                })}
                onActivate={(kind) => onSheetChange(kind as ThreadDefaultKind)}
              />
            </PhoneSection>
          )}
        </>
      )}
      <PhoneSheet
        isOpen={sheet === "default-agent"}
        onClose={() => onSheetChange(null)}
        title="Default agent"
      >
        <PhoneNote>{DEFAULT_AGENT_DESCRIPTION}</PhoneNote>
        <RadioRows
          label="Default agent"
          rows={usable.map(({ id, name }) => ({ value: id, name }))}
          value={chosen?.id}
          onChange={(id) => {
            onMakeDefault(id);
            onSheetChange(null);
          }}
        />
      </PhoneSheet>
      {threadDefaults &&
        THREAD_DEFAULT_ROLES.map((role) => (
          <ThreadDefaultSheet
            key={role.kind}
            role={role}
            pick={threadDefaults[role.kind]}
            agents={answering}
            sheet={sheet}
            onSheetChange={onSheetChange}
            onChange={(patch) => onThreadDefaultChange(role.kind, patch)}
          />
        ))}
    </ComputerPageFrame>
  );
}
