import { readFileSync } from "node:fs";
import type {
  PermissionAsk,
  PermissionDecision,
  ToolOutput,
} from "@ai-leash/acp-core";
import type {
  CanUseTool,
  PermissionResult,
  PermissionUpdate,
} from "@anthropic-ai/claude-agent-sdk";
import { describeTool, mcpName, patchBetween, shortPath } from "./tools.js";

/** `canUseTool`'s third argument (the SDK doesn't export it by name). */
export type CanUseToolOptions = Parameters<CanUseTool>[2];

/**
 * What the model is told when the user rejects a call. Claude Code shows a
 * `deny` message to the model verbatim (`claude-interactions.md` §1).
 */
export const REJECTED = "The user rejected this action.";

/** A Claude permission question for the user, and the SDK result for each answer. */
export interface ClaudeAsk {
  ask: PermissionAsk;
  result(decision: PermissionDecision): PermissionResult;
}

/**
 * `canUseTool` as a permission question. The title names what the call
 * does (Claude Code's `options.title` is declared but never sent, and
 * `displayName` is a bare tool name: `claude-interactions.md` §1); the
 * description is why Claude Code asks (`decisionReason`), else the model's
 * own description of the call.
 *
 * "Allow always" is offered only when Claude Code suggests a rule
 * (`options.suggestions`, unless it says `suppressAlwaysAllowRule`), and
 * then only for this session: every suggestion's `destination` is
 * rewritten to `session` (Bash's would otherwise write
 * `.claude/settings.local.json` into the project), and a suggestion to
 * switch the session into `bypassPermissions` is never passed on (Full
 * access is the user's choice, made through the permission level).
 */
export function toAsk(
  toolName: string,
  input: Record<string, unknown>,
  options: CanUseToolOptions,
  cwd: string,
): ClaudeAsk {
  const d = describeTool(toolName, input, cwd);
  const why = options.decisionReason;
  const own =
    typeof input.description === "string" ? input.description : undefined;
  const fromAgent = options.agentID ? "Asked by a sub-agent." : undefined;
  const description = joinLines(
    why ?? (toolName === "Bash" ? own : undefined),
    fromAgent,
  );
  const updates = sessionRules(options);
  const allowAlwaysLabel =
    updates.length && !options.suppressAlwaysAllowRule
      ? alwaysLabel(updates, cwd)
      : undefined;
  const base = {
    ...(description ? { description } : {}),
    ...(options.toolUseID ? { toolCallId: options.toolUseID } : {}),
    ...(allowAlwaysLabel ? { allowAlwaysLabel } : {}),
  };
  const result = (decision: PermissionDecision): PermissionResult => {
    if (decision === "allow_once") return { behavior: "allow" };
    if (decision === "allow_always")
      return updates.length
        ? { behavior: "allow", updatedPermissions: updates }
        : { behavior: "allow" };
    // A dismissed request (a cancelled turn) stops the turn; a rejection
    // lets Claude carry on knowing it was refused.
    if (decision === "cancelled")
      return { behavior: "deny", message: REJECTED, interrupt: true };
    return { behavior: "deny", message: REJECTED };
  };

  const command = toolName === "Bash" ? input.command : undefined;
  if (typeof command === "string")
    return {
      ask: {
        ...base,
        title: `Run \`${command.split("\n")[0]}\``,
        subject: { type: "command", command, cwd },
      },
      result,
    };

  const mcp = mcpName(toolName);
  const title = mcp
    ? `${options.mcpServer?.name ?? mcp.server}: ${mcp.tool}`
    : d.title;
  return {
    ask: {
      ...base,
      title,
      ...(why || fromAgent
        ? {}
        : options.description && options.description !== d.title
          ? { description: options.description }
          : {}),
      subject: {
        type: "tool_call",
        title,
        kind: d.kind,
        rawInput: input,
        ...(d.locations ? { locations: d.locations } : {}),
        ...(previewOutput(toolName, input, cwd) ?? {}),
      },
    },
    result,
  };
}

/** The suggestions to remember, scoped to this session (see `toAsk`). */
export function sessionRules(options: CanUseToolOptions): PermissionUpdate[] {
  return (options.suggestions ?? [])
    .filter((s) => !(s.type === "setMode" && s.mode === "bypassPermissions"))
    .map((s) => ({ ...s, destination: "session" as const }));
}

/** "Always allow …" naming what the suggestions actually allow. */
export function alwaysLabel(updates: PermissionUpdate[], cwd: string): string {
  const parts: string[] = [];
  for (const u of updates) {
    if (u.type === "addRules" && u.behavior === "allow")
      for (const r of u.rules) parts.push(ruleLabel(r.toolName, r.ruleContent));
    else if (u.type === "setMode" && u.mode === "acceptEdits")
      parts.push("file edits");
    else if (u.type === "addDirectories")
      parts.push(
        `changes in ${u.directories.map((d) => shortPath(d, cwd) || d).join(", ")}`,
      );
  }
  return parts.length
    ? `Always allow ${parts.join(" and ")} in this thread`
    : "Always allow in this thread";
}

function ruleLabel(tool: string, content: string | undefined): string {
  if (!content) return tool;
  if (tool === "Bash") return `\`${content}\``;
  if (tool === "WebFetch" && content.startsWith("domain:"))
    return content.slice("domain:".length);
  if (tool === "Read") return `reading ${content.replace(/^\/\//, "/")}`;
  if (tool === "Edit" || tool === "Write") return `edits to ${content}`;
  return `${tool} ${content}`;
}

/**
 * The change a Write or Edit would make, for the question (before the call
 * runs, so the before-text comes from disk). Nothing when it can't be read.
 */
function previewOutput(
  toolName: string,
  input: Record<string, unknown>,
  cwd: string,
): { output: ToolOutput[] } | undefined {
  const path =
    typeof input.file_path === "string" ? input.file_path : undefined;
  if (!path || (toolName !== "Write" && toolName !== "Edit")) return undefined;
  const before = readText(path);
  let after: string | undefined;
  if (toolName === "Write" && typeof input.content === "string")
    after = input.content;
  else if (
    toolName === "Edit" &&
    before !== null &&
    typeof input.old_string === "string" &&
    typeof input.new_string === "string" &&
    before.includes(input.old_string)
  ) {
    const from = input.old_string;
    const to = input.new_string;
    after =
      input.replace_all === true
        ? before.split(from).join(to)
        : before.replace(from, () => to);
  }
  if (after === undefined) return undefined;
  return {
    output: [
      {
        type: "diff",
        changes: [{ path, operation: before === null ? "add" : "modify" }],
        patch: patchBetween(path, before, after, cwd),
        files: [{ path, oldText: before, newText: after }],
      },
    ],
  };
}

function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function joinLines(...parts: (string | undefined)[]): string | undefined {
  const text = parts.filter(Boolean).join("\n");
  return text || undefined;
}
