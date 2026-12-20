import { randomUUID } from "node:crypto";
import type * as v1 from "@agentclientprotocol/sdk";
import type * as v2 from "@agentclientprotocol/sdk/experimental/v2/unstable";
import type {
  LeashEvent,
  ModelCallUsage,
  PermissionAsk,
  SlashCommand,
  ToolEndStatus,
  ToolKind,
  ToolOutput,
} from "./engine.js";
import { EXT_NAMESPACE, PLAN_APPROVAL_FIELD } from "./extension.js";

interface ToolState {
  title: string;
  kind: ToolKind;
  /** Text streamed with `tool_output`, shown as the result when the end has none. */
  streamed: string;
  open: boolean;
}

/**
 * Per-session mapping state, shared by the v1 and v2 emitters: which tool
 * calls the client knows about and which are still running, and the turn's
 * running token totals.
 */
export class SessionMapper {
  private readonly tools = new Map<string, ToolState>();
  /** The turn's token totals, kept apart by what the records covered. */
  private turnUsage: { call?: v2.Usage; turn?: v2.Usage } = {};

  /** A new turn: forget the last turn's totals. */
  startTurn(): void {
    this.turnUsage = {};
  }

  /**
   * Tool calls the turn left running, closed with `status`: an engine that
   * stops without finishing a call (a cancelled turn) never leaves the client
   * with a spinner.
   */
  closeOpenTools(status: ToolEndStatus): LeashEvent[] {
    const out: LeashEvent[] = [];
    for (const [toolCallId, t] of this.tools)
      if (t.open) out.push({ type: "tool_end", toolCallId, status });
    return out;
  }

  /**
   * Adds one usage record to the turn's totals (ACP end-turn `usage`).
   * Per-call and per-turn records add up apart: an engine that reports
   * both (Claude: each API call, and the result's per-model totals) would
   * otherwise count the same tokens twice.
   */
  addUsage(u: ModelCallUsage): void {
    const scope = u.scope ?? "call";
    const t = this.turnUsage[scope] ?? {
      totalTokens: 0,
      inputTokens: 0,
      outputTokens: 0,
    };
    t.inputTokens += u.inputTokens;
    t.outputTokens += u.outputTokens;
    t.totalTokens += u.inputTokens + u.outputTokens;
    if (u.reasoningTokens !== undefined)
      t.thoughtTokens = (t.thoughtTokens ?? 0) + u.reasoningTokens;
    if (u.cacheReadTokens !== undefined)
      t.cachedReadTokens = (t.cachedReadTokens ?? 0) + u.cacheReadTokens;
    if (u.cacheWriteTokens !== undefined)
      t.cachedWriteTokens = (t.cachedWriteTokens ?? 0) + u.cacheWriteTokens;
    this.turnUsage[scope] = t;
  }

  /** The turn's tokens: its per-turn records' if it had any, else its calls'. */
  turnTotals(): v2.Usage | undefined {
    return this.turnUsage.turn ?? this.turnUsage.call;
  }

  /** ACP v2 updates for one event. */
  toV2(e: LeashEvent): v2.SessionUpdate[] {
    switch (e.type) {
      case "text":
        return [
          {
            sessionUpdate: "agent_message_chunk",
            messageId: messageId(e.messageId),
            content: { type: "text", text: e.text },
          },
        ];
      case "thinking":
        return [
          {
            sessionUpdate: "agent_thought_chunk",
            messageId: messageId(e.messageId),
            content: { type: "text", text: e.text },
          },
        ];
      case "tool_start":
        this.tools.set(e.toolCallId, {
          title: e.title,
          kind: e.kind,
          streamed: "",
          open: true,
        });
        return [
          {
            sessionUpdate: "tool_call_update",
            toolCallId: e.toolCallId,
            ...(e.name ? { name: e.name } : {}),
            title: e.title,
            kind: e.kind,
            status: "in_progress",
            ...(e.rawInput !== undefined ? { rawInput: e.rawInput } : {}),
            ...(e.locations?.length
              ? { locations: e.locations.map((path) => ({ path })) }
              : {}),
          },
        ];
      case "tool_progress":
        return [
          {
            sessionUpdate: "tool_call_update",
            toolCallId: e.toolCallId,
            _meta: { [EXT_NAMESPACE]: { progress: e.message } },
          },
        ];
      case "tool_output": {
        const t = this.tools.get(e.toolCallId);
        if (t) t.streamed += e.text;
        return [
          {
            sessionUpdate: "tool_call_content_chunk",
            toolCallId: e.toolCallId,
            content: {
              type: "content",
              content: { type: "text", text: e.text },
            },
          },
        ];
      }
      case "tool_end": {
        const known = this.tools.get(e.toolCallId);
        const t = this.endTool(e.toolCallId, e.title);
        return [
          {
            sessionUpdate: "tool_call_update",
            toolCallId: e.toolCallId,
            // A call the client never saw start still needs a title.
            ...(known && !e.title ? {} : { title: t.title }),
            ...(known ? {} : { kind: t.kind }),
            status: e.status,
            content: v2Content(e.output, t.streamed, e.status),
            ...(e.rawOutput !== undefined ? { rawOutput: e.rawOutput } : {}),
            ...(e.locations?.length
              ? { locations: e.locations.map((path) => ({ path })) }
              : {}),
          },
        ];
      }
      case "context":
        return [{ sessionUpdate: "usage_update", used: e.used, size: e.size }];
      case "cost":
        // v2's `used` and `size` are optional: a cost-only update leaves
        // the context figures as they were.
        return [
          {
            sessionUpdate: "usage_update",
            cost: {
              amount: e.amount,
              currency: e.currency,
              ...(e.meta ? { _meta: { [EXT_NAMESPACE]: e.meta } } : {}),
            },
          },
        ];
      case "commands":
        return [
          {
            sessionUpdate: "available_commands_update",
            availableCommands: toV2Commands(e.commands),
          },
        ];
      case "quota":
        // Connection-wide, not a session update: acp-core sends it as
        // `quota/status_update`.
        return [];
      case "notice":
        return [
          {
            sessionUpdate: "notice",
            severity: e.severity,
            title: e.title,
            ...(e.description ? { description: e.description } : {}),
            ...(e.meta ? { _meta: { [EXT_NAMESPACE]: e.meta } } : {}),
          },
        ];
      case "plan":
        return [
          {
            sessionUpdate: "plan_update",
            plan:
              "entries" in e
                ? { type: "items", planId: e.planId, entries: e.entries }
                : {
                    type: "markdown",
                    planId: e.planId,
                    content: e.markdown,
                    ...(e.approval
                      ? {
                          _meta: {
                            [EXT_NAMESPACE]: {
                              [PLAN_APPROVAL_FIELD]: e.approval,
                            },
                          },
                        }
                      : {}),
                  },
          },
        ];
      case "plan_removed":
        return [{ sessionUpdate: "plan_removed", planId: e.planId }];
      case "compaction":
        return [compactionUpdate(e)];
      case "user_message":
      case "own_turn":
        // acp-core sends the v2 `user_message` and states itself.
        return [];
      case "subagent":
      case "subagent_event":
        // acp-core owns child sessions (it mints their ids).
        return [];
      case "usage":
      case "charge":
        // Turn totals go on the idle `state_update`; per-call records and
        // per-turn charges go through the ledger extension. Never
        // `usage_update.cost`.
        return [];
    }
  }

  /**
   * ACP v1 updates for one event. v1 has no `notice`, and the v1 client we
   * ship predates it, so notices are dropped rather than sent as reply text.
   * A compaction goes out only to a client that advertised
   * `session.compaction` (`opts.compaction`), as v1 requires.
   */
  toV1(e: LeashEvent, opts: { compaction?: boolean } = {}): v1.SessionUpdate[] {
    switch (e.type) {
      case "text":
        return [
          {
            sessionUpdate: "agent_message_chunk",
            messageId: messageId(e.messageId),
            content: { type: "text", text: e.text },
          },
        ];
      case "thinking":
        return [
          {
            sessionUpdate: "agent_thought_chunk",
            messageId: messageId(e.messageId),
            content: { type: "text", text: e.text },
          },
        ];
      case "tool_start":
        this.tools.set(e.toolCallId, {
          title: e.title,
          kind: e.kind,
          streamed: "",
          open: true,
        });
        return [
          {
            sessionUpdate: "tool_call",
            toolCallId: e.toolCallId,
            title: e.title,
            kind: e.kind,
            status: "in_progress",
            ...(e.rawInput !== undefined ? { rawInput: e.rawInput } : {}),
            ...(e.locations?.length
              ? { locations: e.locations.map((path) => ({ path })) }
              : {}),
          },
        ];
      case "tool_progress":
        return [
          {
            sessionUpdate: "tool_call_update",
            toolCallId: e.toolCallId,
            _meta: { [EXT_NAMESPACE]: { progress: e.message } },
          },
        ];
      case "tool_output": {
        // v1 has no content chunks: resend everything streamed so far.
        const t = this.tools.get(e.toolCallId);
        if (!t) return [];
        t.streamed += e.text;
        return [
          {
            sessionUpdate: "tool_call_update",
            toolCallId: e.toolCallId,
            status: "in_progress",
            content: [
              { type: "content", content: { type: "text", text: t.streamed } },
            ],
          },
        ];
      }
      case "tool_end": {
        const known = this.tools.get(e.toolCallId);
        const t = this.endTool(e.toolCallId, e.title);
        const updates: v1.SessionUpdate[] = [];
        if (!known)
          updates.push({
            sessionUpdate: "tool_call",
            toolCallId: e.toolCallId,
            title: t.title,
            kind: t.kind,
            status: "in_progress",
          });
        updates.push({
          sessionUpdate: "tool_call_update",
          toolCallId: e.toolCallId,
          ...(known && e.title ? { title: e.title } : {}),
          // v1 has no `cancelled` tool status; the content says "Cancelled".
          status: e.status === "cancelled" ? "failed" : e.status,
          content: v1Content(e.output, t.streamed, e.status),
          ...(e.rawOutput !== undefined ? { rawOutput: e.rawOutput } : {}),
          ...(e.locations?.length
            ? { locations: e.locations.map((path) => ({ path })) }
            : {}),
        });
        return updates;
      }
      case "context":
        return [{ sessionUpdate: "usage_update", used: e.used, size: e.size }];
      case "commands":
        return [
          {
            sessionUpdate: "available_commands_update",
            availableCommands: toV1Commands(e.commands),
          },
        ];
      case "plan":
        // v1 plans are checklists only; a Markdown plan has no v1 shape.
        // and has no `cancelled` status: cancelled items are left out.
        return "entries" in e
          ? [
              {
                sessionUpdate: "plan",
                entries: e.entries.flatMap((x) =>
                  x.status === "cancelled" ? [] : [{ ...x, status: x.status }],
                ),
              },
            ]
          : [];
      case "plan_removed":
        // v1 has one plan per session; an empty one clears it.
        return [{ sessionUpdate: "plan", entries: [] }];
      case "compaction":
        return opts.compaction ? [compactionUpdate(e)] : [];
      case "notice":
      case "usage":
      case "charge":
      case "user_message":
      case "own_turn":
      // v1's `usage_update` needs `used` and `size`, so a cost alone has no
      // v1 shape; quota has no v1 counterpart.
      case "cost":
      case "quota":
      case "subagent":
      case "subagent_event":
        // No v1 counterpart (v1 has no notices or sub-agents).
        return [];
    }
  }

  private endTool(toolCallId: string, title: string | undefined): ToolState {
    const t = this.tools.get(toolCallId) ?? {
      title: title ?? "Tool call",
      kind: "other" as const,
      streamed: "",
      open: false,
    };
    if (title) t.title = title;
    t.open = false;
    this.tools.set(toolCallId, t);
    return t;
  }
}

/**
 * Engines must tag every chunk; this is the backstop. An untagged chunk is
 * exactly what made Copilot's status lines read as reply text (Task 126),
 * so a missing id becomes a fresh one rather than an omitted field.
 */
/** A compaction's `compaction_update`, the same in v1 and v2. */
function compactionUpdate(e: Extract<LeashEvent, { type: "compaction" }>) {
  return {
    sessionUpdate: "compaction_update" as const,
    compactionId: e.compactionId,
    status: e.status,
    ...(e.summary
      ? { summary: [{ type: "text" as const, text: e.summary }] }
      : {}),
    ...(e.error ? { error: e.error } : {}),
  };
}

function messageId(id: string): string {
  return id || randomUUID();
}

function v2Content(
  output: ToolOutput[] | undefined,
  streamed: string,
  status: ToolEndStatus,
): v2.ToolCallContent[] {
  const parts = output ?? fallbackOutput(streamed, status);
  return parts.map((o): v2.ToolCallContent => {
    if (o.type === "text")
      return { type: "content", content: { type: "text", text: o.text } };
    return {
      type: "diff",
      changes: o.changes.map(
        (c) => ({ operation: c.operation, path: c.path }) as v2.DiffChange,
      ),
      ...(o.patch
        ? { patch: { format: "git_patch" as const, text: o.patch } }
        : {}),
    };
  });
}

function v1Content(
  output: ToolOutput[] | undefined,
  streamed: string,
  status: ToolEndStatus,
): v1.ToolCallContent[] {
  const parts = output ?? fallbackOutput(streamed, status);
  const out: v1.ToolCallContent[] = [];
  for (const o of parts) {
    if (o.type === "text") {
      out.push({ type: "content", content: { type: "text", text: o.text } });
    } else if (o.files?.length) {
      for (const f of o.files)
        out.push({
          type: "diff",
          path: f.path,
          oldText: f.oldText,
          newText: f.newText,
        });
    } else {
      // v1 diffs need the full text; without it, name the changes.
      const text = o.changes
        .map((c) => `${operationLabel(c.operation)} ${c.path}`)
        .join("\n");
      out.push({ type: "content", content: { type: "text", text } });
    }
  }
  return out;
}

function fallbackOutput(streamed: string, status: ToolEndStatus): ToolOutput[] {
  if (streamed) return [{ type: "text", text: streamed }];
  if (status === "cancelled") return [{ type: "text", text: "Cancelled" }];
  return [];
}

function operationLabel(op: "add" | "modify" | "delete"): string {
  return op === "add" ? "Created" : op === "delete" ? "Deleted" : "Edited";
}

export function toV2Commands(
  commands: readonly SlashCommand[],
): v2.AvailableCommand[] {
  return commands.map((c) => ({
    type: "command" as const,
    name: c.name,
    description: c.description,
    ...(c.hint ? { input: { type: "text" as const, hint: c.hint } } : {}),
  }));
}

export function toV1Commands(
  commands: readonly SlashCommand[],
): v1.AvailableCommand[] {
  return commands.map((c) => ({
    name: c.name,
    description: c.description,
    ...(c.hint ? { input: { hint: c.hint } } : {}),
  }));
}

/** The permission request's tool call, for v1 (`toolCall`) and v2 (`tool_call` subject). */
export function permissionToolCall(ask: PermissionAsk) {
  const s = ask.subject;
  const base = { toolCallId: ask.toolCallId ?? randomUUID() };
  if (s.type === "command")
    return {
      ...base,
      title: ask.title,
      kind: "execute" as const,
      rawInput: { command: s.command, cwd: s.cwd },
    };
  return {
    ...base,
    title: s.title,
    kind: s.kind,
    ...(s.rawInput !== undefined ? { rawInput: s.rawInput } : {}),
    ...(s.locations?.length
      ? { locations: s.locations.map((path) => ({ path })) }
      : {}),
  };
}

export function permissionToolCallContentV1(
  ask: PermissionAsk,
): v1.ToolCallContent[] | undefined {
  const s = ask.subject;
  if (s.type !== "tool_call" || !s.output) return undefined;
  return v1Content(s.output, "", "completed");
}

export function permissionToolCallContentV2(
  ask: PermissionAsk,
): v2.ToolCallContent[] | undefined {
  const s = ask.subject;
  if (s.type !== "tool_call" || !s.output) return undefined;
  return v2Content(s.output, "", "completed");
}
