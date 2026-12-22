import { type AddKind, AgentSetup } from "@ai-leash/ui/settings";
import { useAgentClis } from "./useAgentClis";

/** "Add an agent" on its own: the new-thread screen with no usable agent. */
export default function AgentSetupCard({
  onAdd,
}: {
  onAdd: (kind: AddKind) => void;
}) {
  const { clis, addCli } = useAgentClis();
  return (
    <AgentSetup
      clis={clis}
      onAddCli={(cli) => void addCli(cli)}
      onAdd={onAdd}
    />
  );
}
