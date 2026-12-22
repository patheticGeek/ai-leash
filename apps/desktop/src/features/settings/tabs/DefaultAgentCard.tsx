import { Selector } from "@astryxdesign/core/Selector";
import { Bot } from "lucide-react";
import {
  isUsable,
  useBackends,
  useDefaultBackendId,
} from "../../../data/backends";
import { CONTROL_WIDTH, SettingsCard, SettingsRow } from "../SettingsCard";
import ThreadDefaultsCard from "./ThreadDefaultsCard";
import { useMakeDefaultBackend } from "./useMakeDefaultBackend";

// The agent a thread starts on when nothing picks one.
export default function DefaultAgentCard() {
  const enabled = useBackends().filter(isUsable);
  const defaultId = useDefaultBackendId();
  const select = useMakeDefaultBackend();

  return (
    <SettingsCard title="New threads">
      <SettingsRow
        title="Default agent"
        icon={Bot}
        description="The agent a new thread starts on unless you pick another."
        control={
          <Selector
            label="Default agent"
            isLabelHidden
            size="sm"
            width={CONTROL_WIDTH}
            value={defaultId}
            placeholder="Add an agent first"
            onChange={(v) => v && select(v)}
            options={enabled.map((b) => ({ value: b.id, label: b.label }))}
          />
        }
      />
    </SettingsCard>
  );
}

// The default agent and the per-thread-type defaults: Settings → Agents, under
// the agent list, and the first-run setup's Thread step.
export function ThreadDefaultsCards() {
  return (
    <>
      <DefaultAgentCard />
      <SettingsCard title="Default model, effort and permission level">
        <ThreadDefaultsCard
          title="Side thread"
          description="Used when a side thread has no explicit choice."
          kind="sideThread"
        />
        <ThreadDefaultsCard
          title="Project thread"
          description="Used when a project thread has no explicit choice."
          kind="projectThread"
        />
        <ThreadDefaultsCard
          title="Task and other threads"
          description="Used when a task or any other thread has no explicit choice."
          kind="taskThread"
        />
      </SettingsCard>
    </>
  );
}
