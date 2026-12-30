import type { AgentConfig } from "../types/index.ts";

/**
 * Whether an agent can answer a thread: turned on, and (one that comes with AI
 * Leash) installed on this computer. What the thread bar, pickers and defaults
 * offer.
 */
export function isUsable(agent: AgentConfig): boolean {
  return agent.isEnabled && !agent.unavailable;
}
