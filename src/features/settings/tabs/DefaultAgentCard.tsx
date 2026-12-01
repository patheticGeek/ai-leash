import { Selector } from "@astryxdesign/core/Selector";
import { Bot } from "lucide-react";
import {
  setDefaultBackend,
  useBackends,
  useDefaultBackendId,
} from "../../../data/backends";
import { usePreference, useSetPreferences } from "../../../data/preferences";
import { CONTROL_WIDTH, SettingsCard, SettingsRow } from "../SettingsCard";

const ROLES = ["sideChat", "projectChat", "subAgent", "taskChat"] as const;

// The agent a chat starts on when nothing picks one. The per-chat defaults
// below follow it (their thinking and permission pickers show its options), so
// changing it clears the model, effort and mode of every chat type that
// follows the default — they belonged to the old agent.
export default function DefaultAgentCard() {
  const enabled = useBackends().filter((b) => b.enabled);
  const defaultId = useDefaultBackendId();
  const roleBackends = {
    sideChat: usePreference("sideChatDefaultBackend"),
    projectChat: usePreference("projectChatDefaultBackend"),
    subAgent: usePreference("subAgentDefaultBackend"),
    taskChat: usePreference("taskChatDefaultBackend"),
  };
  const setPreferences = useSetPreferences();

  function select(id: string) {
    if (id === defaultId) return;
    const patch: Record<string, string> = {};
    for (const role of ROLES) {
      if (roleBackends[role]) continue;
      patch[`${role}DefaultModel`] = "";
      patch[`${role}DefaultEffort`] = "";
      patch[`${role}DefaultAgentMode`] = "";
    }
    setPreferences(patch);
    void setDefaultBackend(id);
  }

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
