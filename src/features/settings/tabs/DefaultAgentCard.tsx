import { Link } from "@astryxdesign/core/Link";
import { Selector } from "@astryxdesign/core/Selector";
import { Bot } from "lucide-react";
import {
  setDefaultBackend,
  useBackends,
  useDefaultBackendId,
} from "../../../data/backends";
import { usePreference, useSetPreferences } from "../../../data/preferences";
import { CONTROL_WIDTH, SettingsCard, SettingsRow } from "../SettingsCard";

const ROLES = [
  "sideChat",
  "projectChat",
  "subAgent",
  "helper",
  "taskChat",
] as const;

/**
 * Sets the Default backend (`set_default_backend`). The per-chat defaults
 * follow it (their thinking and permission pickers show its options), so
 * changing it clears the model, effort and mode of every chat type that
 * follows the default — they belonged to the old agent. Shared by this card's
 * selector and the Agents panel's "Make default" item.
 */
export function useMakeDefaultBackend(): (id: string) => void {
  const defaultId = useDefaultBackendId();
  const roleBackends = {
    sideChat: usePreference("sideChatDefaultBackend"),
    projectChat: usePreference("projectChatDefaultBackend"),
    subAgent: usePreference("subAgentDefaultBackend"),
    helper: usePreference("helperDefaultBackend"),
    taskChat: usePreference("taskChatDefaultBackend"),
  };
  const setPreferences = useSetPreferences();

  return (id: string) => {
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
  };
}

// The agent a chat starts on when nothing picks one. In Settings it links to
// the Agents panel, where agents are added and set up; the first-run setup
// leaves the link out (its Back button goes there).
export default function DefaultAgentCard({
  onOpenAgents,
}: {
  onOpenAgents?: () => void;
}) {
  const enabled = useBackends().filter((b) => b.enabled);
  const defaultId = useDefaultBackendId();
  const select = useMakeDefaultBackend();

  return (
    <SettingsCard title="New chats">
      <SettingsRow
        title="Default backend"
        icon={Bot}
        description={
          <>
            The backend a new chat starts on unless you pick another.
            {onOpenAgents && (
              <>
                {" "}
                Add or set up agents in{" "}
                <Link type="supporting" onClick={onOpenAgents}>
                  Agents settings
                </Link>
                .
              </>
            )}
          </>
        }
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
