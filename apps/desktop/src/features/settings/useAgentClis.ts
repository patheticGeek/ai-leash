import type { SetupCli } from "@ai-leash/ui/settings";
import { useQuery } from "@tanstack/react-query";
import { saveAgent, useAgentConfigs } from "../../data/agentSettings";
import { qk } from "../../data/keys";
import { host } from "../../lib/host";

/**
 * The agent programs found on this computer, and adding one as an agent. The
 * built-in agents are always listed, so they aren't offered here.
 */
export function useAgentClis(): {
  clis: SetupCli[];
  addCli: (cli: SetupCli) => Promise<void>;
} {
  const agents = useAgentConfigs();
  const { data } = useQuery({
    queryKey: qk.agentPrograms,
    queryFn: () => host.request("agents.find_programs", {}),
    staleTime: 60_000,
  });
  const clis = (data?.programs ?? []).map((program) => ({
    ...program,
    isAdded: agents.some((a) => a.id === program.id && a.isEnabled),
  }));

  const addCli = ({ id, name, launchCommand }: SetupCli) => {
    const existing = agents.find((a) => a.id === id);
    return saveAgent(
      existing
        ? { ...existing, isEnabled: true }
        : { id, name, isEnabled: true, kind: "acp", launchCommand },
    );
  };

  return { clis, addCli };
}
