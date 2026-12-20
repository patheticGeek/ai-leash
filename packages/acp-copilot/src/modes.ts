import type { ConfigSelect } from "@ai-leash/acp-core";

/**
 * Copilot's agent modes (`SessionMode`: `interactive | plan | autopilot`,
 * set with `rpc.mode.set`, probed in `copilot-config.md`). `plan` is
 * acp-core's built-in Planner (the `agent` option), not a mode of its own
 * here. Autopilot is offered as its own option only when the `--autopilot`
 * setting is on (or Copilot put the session in it).
 */
export const AGENT_MODE_CONFIG_ID = "agent-mode";

/** What `rpc.mode.get`/`set` and `session.mode_changed` speak. */
export type CopilotMode = "interactive" | "plan" | "autopilot";

/** The modes outside plan mode, which this option picks between. */
export type AgentMode = "interactive" | "autopilot";

const MODES: { value: AgentMode; name: string; description: string }[] = [
  {
    value: "interactive",
    name: "Agent",
    description:
      "Works on your request, asking before actions that need approval",
  },
  {
    value: "autopilot",
    name: "Autopilot",
    description: "Keeps going until the task is done",
  },
];

export function isAgentMode(
  value: string,
  autopilot: boolean,
): value is AgentMode {
  return value === "interactive" || (autopilot && value === "autopilot");
}

/** The option, or none when there is nothing to pick (Autopilot off). */
export function agentModeOption(
  current: AgentMode,
  autopilot: boolean,
): ConfigSelect | undefined {
  if (!autopilot) return undefined;
  return {
    id: AGENT_MODE_CONFIG_ID,
    name: "Agent mode",
    description: "How Copilot works through a request",
    category: "mode",
    currentValue: current,
    options: MODES.map((m) => ({ ...m })),
  };
}
