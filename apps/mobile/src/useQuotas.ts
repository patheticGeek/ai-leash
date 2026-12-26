import { QUOTAS, useTopic } from "@ai-leash/client/topics";
import { supports } from "@ai-leash/core/remote";
import type { AgentQuota } from "@ai-leash/core/types";
import { mainMeter, navPanelAgentIds } from "@ai-leash/core/workspace";
import { useDevicePreferences } from "./devicePreferences";
import type { ComputerHost } from "./link/computerHosts";
import type { ComputerLink } from "./link/hostLink";

const NONE: AgentQuota[] = [];

/** How much of its limits each of the computer's agents has used. None from a
 * computer that's too old to say. */
export const useQuotas = (
  { topics }: ComputerHost,
  current: ComputerLink,
): AgentQuota[] =>
  useTopic(topics, QUOTAS, supports(current, "usage") ? {} : null).value ??
  NONE;

/** The limits on Home: every agent's, and those that it has room for. */
export function useHomeLimits(computer: ComputerHost, current: ComputerLink) {
  const { showUsageInSidebar, sidebarUsageAgents } = useDevicePreferences();
  const quotas = useQuotas(computer, current);
  if (!showUsageInSidebar) return { quotas, limits: NONE };
  const agents = quotas.filter((q) => mainMeter(q) !== null);
  const limits = navPanelAgentIds(agents, sidebarUsageAgents).flatMap(
    (id) => agents.find((a) => a.agent.id === id) ?? [],
  );
  return { quotas, limits };
}
