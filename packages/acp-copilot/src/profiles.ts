import type { AgentProfile } from "@ai-leash/acp-core";
import type { CustomAgentConfig } from "@microsoft/copilot-sdk";

/**
 * The client's agent profiles on Copilot (`@microsoft/copilot-sdk` 2.0.15,
 * `dist/types.d.ts`, `generated/rpc.d.ts`): every profile is a custom
 * agent (`agents.definitions`, the SDK's `customAgents` of earlier
 * versions), the selected one is `agents.selected` at setup and
 * `rpc.agent.select` / `rpc.agent.deselect` mid-session. Definitions
 * aren't persisted, so they go out on every create and resume. Copilot's
 * own agent files never load: `enableConfigDiscovery` stays off (its
 * default) and `agents.directories` (the old `agentDirectories`) is never
 * set, so the SDK discovers nothing.
 *
 * A custom agent has no deny list: a profile's disallowed tools don't
 * apply on Copilot, only its `tools`.
 */
export function customAgents(
  profiles: readonly AgentProfile[],
): CustomAgentConfig[] {
  return profiles.map((p) => ({
    name: p.name,
    prompt: p.instructions,
    ...(p.description ? { description: p.description } : {}),
    ...(p.tools ? { tools: p.tools } : {}),
    ...(p.model ? { model: p.model } : {}),
    ...(p.effort
      ? { reasoningEffort: p.effort as CustomAgentConfig["reasoningEffort"] }
      : {}),
  }));
}
