import type { ConfigSelect, PermissionLevel } from "@ai-leash/acp-core";
import type { PermissionMode } from "@anthropic-ai/claude-agent-sdk";

/**
 * Claude Code's permission mode for each of our levels (the plan's table,
 * Q9). Counterparts, not identical policies: `default` asks before what
 * Claude Code considers risky (read-only commands and reads inside the
 * folder aren't asked, `claude-interactions.md` §2), `auto` lets Claude
 * Code's classifier decide, and `bypassPermissions` asks nothing.
 */
export const CLAUDE_MODE = {
  "ask-first": "default",
  "auto-review": "auto",
  "full-access": "bypassPermissions",
} as const satisfies Record<PermissionLevel, PermissionMode>;

/**
 * The agent mode next to the permission level: Claude Code's `plan`
 * permission mode, as Copilot's adapter offers its own Plan mode
 * (`agent-mode`, the same ids). Claude has no autopilot.
 */
export const AGENT_MODE_CONFIG_ID = "agent-mode";

export type AgentMode = "agent" | "plan";

const MODES: { value: AgentMode; name: string; description: string }[] = [
  {
    value: "agent",
    name: "Agent",
    description:
      "Works on your request, asking before actions that need approval",
  },
  {
    value: "plan",
    name: "Plan",
    description: "Writes a plan for you to approve before changing anything",
  },
];

export function isAgentMode(value: string): value is AgentMode {
  return MODES.some((m) => m.value === value);
}

export function agentModeOption(current: AgentMode): ConfigSelect {
  return {
    id: AGENT_MODE_CONFIG_ID,
    name: "Agent mode",
    description: "How Claude works through a request",
    category: "mode",
    currentValue: current,
    options: MODES.map((m) => ({ ...m })),
  };
}

/** The permission mode a session runs in, for its level and agent mode. */
export function permissionMode(
  level: PermissionLevel,
  mode: AgentMode,
): PermissionMode {
  return mode === "plan" ? "plan" : CLAUDE_MODE[level];
}
