import type { ConfigSelect } from "@ai-leash/acp-core";

/**
 * Copilot's agent modes (`SessionMode`: `interactive | plan | autopilot`,
 * set with `rpc.mode.set`, probed in `copilot-config.md`) as a config
 * option, next to the permission level. The same three choices
 * `copilot --acp` offers as its modes (Agent, Plan, Autopilot). Autopilot
 * is only offered when the `--autopilot` setting is on.
 */
export const AGENT_MODE_CONFIG_ID = "agent-mode";

export type AgentMode = "interactive" | "plan" | "autopilot";

const MODES: { value: AgentMode; name: string; description: string }[] = [
  {
    value: "interactive",
    name: "Agent",
    description:
      "Works on your request, asking before actions that need approval",
  },
  {
    value: "plan",
    name: "Plan",
    description: "Writes a plan for you to approve before changing anything",
  },
  {
    value: "autopilot",
    name: "Autopilot",
    description: "Keeps going until the task is done",
  },
];

export function agentModes(autopilot: boolean): AgentMode[] {
  return MODES.map((m) => m.value).filter(
    (m) => autopilot || m !== "autopilot",
  );
}

export function isAgentMode(
  value: string,
  autopilot: boolean,
): value is AgentMode {
  return (agentModes(autopilot) as string[]).includes(value);
}

export function agentModeOption(
  current: AgentMode,
  autopilot: boolean,
): ConfigSelect {
  const offered = agentModes(autopilot);
  return {
    id: AGENT_MODE_CONFIG_ID,
    name: "Agent mode",
    description: "How Copilot works through a request",
    category: "mode",
    currentValue: current,
    options: MODES.filter((m) => offered.includes(m.value)).map((m) => ({
      value: m.value,
      name: m.name,
      description: m.description,
    })),
  };
}
