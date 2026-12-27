import { QUOTAS, useTopic } from "@ai-leash/client/topics";
import { supports } from "@ai-leash/core/remote";
import type { AgentQuota } from "@ai-leash/core/types";
import { mainMeter, navPanelAgentIds } from "@ai-leash/core/workspace";
import {
  changeDevicePreferences,
  readDevicePreferences,
  useDevicePreferences,
} from "./devicePreferences";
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

/** Which of the computer's agents have their limits on Home, by id; null until
 * some are picked. */
export function useLimitAgents(
  computerId: string,
): [string[] | null, (agentIds: string[]) => void] {
  const { limitAgents } = useDevicePreferences();
  const pick = (agentIds: string[]) =>
    changeDevicePreferences({
      limitAgents: {
        ...readDevicePreferences().limitAgents,
        [computerId]: agentIds,
      },
    });
  return [limitAgents[computerId] ?? null, pick];
}

/** The limits on Home: every agent's, and those that it has room for. */
export function useHomeLimits(computer: ComputerHost, current: ComputerLink) {
  const { showUsageInSidebar } = useDevicePreferences();
  const [chosen] = useLimitAgents(current.id);
  const quotas = useQuotas(computer, current);
  if (!showUsageInSidebar) return { quotas, limits: NONE };
  const agents = quotas.filter((q) => mainMeter(q) !== null);
  const limits = navPanelAgentIds(agents, chosen).flatMap(
    (id) => agents.find((a) => a.agent.id === id) ?? [],
  );
  return { quotas, limits };
}
