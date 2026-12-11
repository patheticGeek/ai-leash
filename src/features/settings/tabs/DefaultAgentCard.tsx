import { Link } from "@astryxdesign/core/Link";
import { Selector } from "@astryxdesign/core/Selector";
import { Bot } from "lucide-react";
import { useBackends, useDefaultBackendId } from "../../../data/backends";
import { CONTROL_WIDTH, SettingsCard, SettingsRow } from "../SettingsCard";
import { useMakeDefaultBackend } from "./useMakeDefaultBackend";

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
