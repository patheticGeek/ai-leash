import type { PermissionLevel } from "@ai-leash/acp-core";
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
 * The permission mode a session runs in, for its level and whether it plans
 * first: Claude Code's `plan` mode is acp-core's built-in Planner (the
 * `agent` option), not an option of its own.
 */
export function permissionMode(
  level: PermissionLevel,
  planning: boolean,
): PermissionMode {
  return planning ? "plan" : CLAUDE_MODE[level];
}
