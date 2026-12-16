import { Selector } from "@astryxdesign/core/Selector";
import { Bot } from "lucide-react";
import { useBackends, useDefaultBackendId } from "../../../data/backends";
import { CONTROL_WIDTH, SettingsCard, SettingsRow } from "../SettingsCard";
import ChatDefaultsCard from "./ChatDefaultsCard";
import { useMakeDefaultBackend } from "./useMakeDefaultBackend";

// The agent a chat starts on when nothing picks one.
export default function DefaultAgentCard() {
  const enabled = useBackends().filter((b) => b.enabled);
  const defaultId = useDefaultBackendId();
  const select = useMakeDefaultBackend();

  return (
    <SettingsCard title="New chats">
      <SettingsRow
        title="Default backend"
        icon={Bot}
        description="The backend a new chat starts on unless you pick another."
        control={
          <Selector
            label="Default backend"
            isLabelHidden
            size="sm"
            width={CONTROL_WIDTH}
            value={defaultId}
            placeholder="Add a backend first"
            onChange={(v) => v && select(v)}
            options={enabled.map((b) => ({ value: b.id, label: b.label }))}
          />
        }
      />
    </SettingsCard>
  );
}

// The default agent and the per-chat-type defaults: Settings → Agents, under
// the agent list, and the first-run setup's Chat step.
export function ChatDefaultsCards() {
  return (
    <>
      <DefaultAgentCard />
      <SettingsCard title="Default model, effort and permission">
        <ChatDefaultsCard
          title="Side chat"
          description="Used when a side chat has no explicit choice."
          kind="sideChat"
        />
        <ChatDefaultsCard
          title="Project chat"
          description="Used when a project chat has no explicit choice."
          kind="projectChat"
        />
        <ChatDefaultsCard
          title="Sub-agent"
          description="Used when a one-shot sub-agent has no explicit choice."
          kind="subAgent"
        />
        <ChatDefaultsCard
          title="Helper"
          description="Used when a long-lived helper has no explicit choice."
          kind="helper"
        />
        <ChatDefaultsCard
          title="Task and normal chat"
          description="Used when a task or regular chat has no explicit choice."
          kind="taskChat"
        />
      </SettingsCard>
    </>
  );
}
