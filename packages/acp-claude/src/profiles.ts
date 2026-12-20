import {
  type AgentProfile,
  type ProfileSelection,
  profilePromptSection,
} from "@ai-leash/acp-core";
import type { AgentDefinition, Options } from "@anthropic-ai/claude-agent-sdk";

/**
 * The client's agent profiles on Claude Code (`@anthropic-ai/claude-agent-
 * sdk` 0.3.352, `sdk.d.ts`):
 *
 * - The selected profile shapes the main agent through options we already
 *   send: its instructions join our `systemPrompt.append`, its `tools` are
 *   the built-in tool set (`Options.tools`, which leaves MCP tools alone),
 *   its disallowed tools join `disallowedTools`. The SDK's own main-thread
 *   agent (`Options.agent`, the `--agent` flag, or `Settings.agent` through
 *   `applyFlagSettings`) isn't used: it applies the agent's own system
 *   prompt to the main conversation, and how that sits with Claude Code's
 *   preset and our append, and whether it switches live, isn't probed.
 *   The append, re-read at every query start, is (Q11).
 * - Every profile with a description is also a sub-agent for Claude's
 *   `Agent` tool (`Options.agents`), unless the client's sub-agents replace
 *   that tool. Claude Code's own agent files (`.claude/agents`) never load:
 *   the adapter loads no settings files (`settingSources: []`).
 */

/** `AgentDefinition.effort`'s named levels. */
const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
type Effort = (typeof EFFORTS)[number];

function isEffort(value: string | undefined): value is Effort {
  return (EFFORTS as readonly string[]).includes(value ?? "");
}

/**
 * The profiles as Claude sub-agents. A profile without a description is
 * left out: the model picks a sub-agent by its description, which the SDK
 * requires.
 */
export function subAgents(
  profiles: readonly AgentProfile[],
): Record<string, AgentDefinition> | undefined {
  const out: Record<string, AgentDefinition> = {};
  for (const p of profiles) {
    if (!p.description) continue;
    out[p.name] = {
      description: p.description,
      prompt: p.instructions,
      ...(p.tools ? { tools: p.tools } : {}),
      ...(p.disallowedTools ? { disallowedTools: p.disallowedTools } : {}),
      ...(p.model ? { model: p.model } : {}),
      ...(isEffort(p.effort) ? { effort: p.effort } : {}),
    };
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * What the selected profile adds to a query's options: the prompt section
 * (joined to the append), the built-in tool set, and tools taken away.
 * Everything here is fixed for the life of a query, so a change means a
 * restart (see `profileKey`).
 */
export function profileOptions(selection: ProfileSelection): {
  prompt?: string;
  tools?: Options["tools"];
  disallowed: string[];
} {
  const p = selection.profile;
  if (!p) return { disallowed: [] };
  return {
    prompt: profilePromptSection(p),
    ...(p.tools ? { tools: p.tools } : {}),
    disallowed: p.disallowedTools ?? [],
  };
}
