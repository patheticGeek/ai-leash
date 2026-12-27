import { useAgentConfigs } from "@/data/agentSettings";

// An agent's name as Settings > Agents has it now (by its id), else the
// name the caller kept (a quota snapshot's, the ledger's engine name).
export function useAgentName(): (id: string, fallback: string) => string {
  const agents = useAgentConfigs();
  return (id, fallback) => agents.find((a) => a.id === id)?.name ?? fallback;
}
