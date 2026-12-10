import { useQuery } from "@tanstack/react-query";
import { queryClient } from "../lib/queryClient";
import { type AgentProfileInput, api } from "../lib/tauriApi";
import { qk } from "./keys";

// Helper-agent profiles (`agent_profiles.rs`) as Settings shows them: the
// built-ins, the user's global ones, and `projectRoot`'s checked-in ones.
// Read from disk on each fetch; saving or deleting a global one refetches.
export function useAgentProfiles(projectRoot: string | null) {
  const query = useQuery({
    queryKey: qk.agentProfiles(projectRoot),
    queryFn: () => api.listAgentProfiles(projectRoot),
  });
  return {
    view: query.data,
    isLoading: query.isPending,
    error: query.error,
    refetch: query.refetch,
  };
}

export async function saveGlobalAgentProfile(
  profile: AgentProfileInput,
  previousName: string | null,
): Promise<void> {
  await api.saveGlobalAgentProfile(profile, previousName);
  await queryClient.invalidateQueries({ queryKey: qk.agentProfilesAll });
}

export async function deleteGlobalAgentProfile(name: string): Promise<void> {
  await api.deleteGlobalAgentProfile(name);
  await queryClient.invalidateQueries({ queryKey: qk.agentProfilesAll });
}

/** A profile name as a label: "planner" → "Planner". */
export function profileLabel(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1);
}
