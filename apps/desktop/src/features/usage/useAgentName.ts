import { useBackends } from "@/data/backends";

// An agent's name as Settings > Agents has it now (by registry id), else the
// name the caller kept (a quota snapshot's, the ledger's engine name).
export function useAgentName(): (id: string, fallback: string) => string {
  const backends = useBackends();
  return (id, fallback) => backends.find((b) => b.id === id)?.label ?? fallback;
}
