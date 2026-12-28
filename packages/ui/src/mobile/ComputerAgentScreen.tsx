import type { AgentCheck, ListedAgent } from "@ai-leash/core/types";
import { Button } from "@astryxdesign/core/Button";
import { Token } from "@astryxdesign/core/Token";
import { PanelSkeletonRows } from "../panels/PanelStates";
import { AGENT_KINDS } from "../settings/agentList";
import { ConnectionCheck } from "../settings/ConnectionCheck";
import { ComputerPageFrame } from "./ComputerPageFrame";
import { type ComputerPageProps, canChange } from "./computerPages";
import { isUsableListed } from "./listedAgents";
import { PhoneNote, PhoneSection } from "./PhoneRows";
import { SheetForm } from "./PhoneSheet";
import { SettingRow } from "./SettingRow";

export interface ComputerAgentScreenProps extends ComputerPageProps {
  // Null until the computer has said, or (`isGone`) it has none by that id.
  agent: ListedAgent | null;
  isGone?: boolean;
  isDefault: boolean;
  onMakeDefault: (id: string) => void;
  onCheck: (id: string) => Promise<AgentCheck>;
}

// One of a computer's agents: making it the default, and checking that it can
// be reached.
export function ComputerAgentScreen({
  agent,
  isGone = false,
  isDefault,
  onMakeDefault,
  onCheck,
  ...page
}: ComputerAgentScreenProps) {
  if (!agent) {
    return (
      <ComputerPageFrame {...page} title="Agent">
        {isGone ? (
          <PhoneNote>This agent was deleted.</PhoneNote>
        ) : (
          <PanelSkeletonRows />
        )}
      </ComputerPageFrame>
    );
  }
  const { id, name, kind, unavailable, isTurnedOff } = agent;
  const isUsable = isUsableListed(agent);
  return (
    <ComputerPageFrame
      {...page}
      title={name}
      titleEnd={isDefault && isUsable && <Token size="sm" label="Default" />}
    >
      {unavailable && <PhoneNote>{unavailable}</PhoneNote>}
      {isTurnedOff && <PhoneNote>Turned off</PhoneNote>}
      {!isDefault && isUsable && canChange(page) && (
        <SheetForm>
          <Button
            variant="secondary"
            size="lg"
            width="100%"
            label="Make default"
            onClick={() => onMakeDefault(id)}
          />
        </SheetForm>
      )}
      <PhoneSection
        title={kind === "unknown" ? "Agent" : AGENT_KINDS[kind].label}
      >
        <ConnectionCheck
          // What was found is of this one.
          key={id}
          size="lg"
          isDisabled={page.connection.phase !== "connected"}
          onCheck={() => onCheck(id)}
          row={({ title, icon, description, control }) => (
            <SettingRow title={title} icon={icon} description={description}>
              {control}
            </SettingRow>
          )}
        />
      </PhoneSection>
    </ComputerPageFrame>
  );
}
