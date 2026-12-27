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
  const isOn = (id: string) => agents.some((a) => a.id === id && a.isEnabled);
  // A server counts as added when an enabled Ollama provider points at it.
  const servesAt = (host: string) =>
    agents.some(
      (a) =>
        a.kind === "ollama" &&
        a.isEnabled &&
        (a.host || "localhost:11434") === host,
    );
  const clis: SetupCli[] = [
    ...(data?.servers ?? []).map((server) => ({
      ...server,
      isAdded: isOn(server.id) || servesAt(server.host),
    })),
    ...(data?.programs ?? []).map((program) => ({
      ...program,
      isAdded: isOn(program.id),
    })),
  ];

  const addCli = ({ id, name, launchCommand, host }: SetupCli) => {
    const existing = agents.find((a) => a.id === id);
    if (existing) return saveAgent({ ...existing, isEnabled: true });
    return saveAgent(
      host !== undefined
        ? { id, name, isEnabled: true, kind: "ollama", host }
        : {
            id,
            name,
            isEnabled: true,
            kind: "acp",
            launchCommand: launchCommand ?? "",
          },
    );
  };

  return { clis, addCli };
}
