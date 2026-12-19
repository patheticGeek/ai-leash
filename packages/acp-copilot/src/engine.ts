import type {
  Engine,
  EngineSession,
  LeashEvent,
  McpServerSpec,
  PermissionLevel,
  PromptPart,
  SessionHost,
  SessionSetup,
  ToolOutput,
  TurnEnd,
} from "@ai-leash/acp-core";
import type {
  CreateSessionOptions,
  MCPServerConfig,
  MessageOptions,
  PermissionHandler,
  ResumeSessionOptions,
  SessionEvent,
} from "@microsoft/copilot-sdk";
import {
  COPILOT_MODE,
  type FileTexts,
  judgeApproves,
  toAsk,
} from "./permissions.js";
import { describeTool, TURN_END_TOOLS } from "./tools.js";

/** The parts of `CopilotSession` the engine uses (a fake stands in for tests). */
export interface CopilotSessionLike {
  readonly sessionId: string;
  send(options: MessageOptions): Promise<string>;
  abort(): Promise<void>;
  disconnect(): Promise<void>;
  readonly permissionModeResult?:
    | { success: boolean; mode: string; reason?: string }
    | undefined;
  readonly rpc: {
    permissions: {
      setMode(params: {
        mode: (typeof COPILOT_MODE)[PermissionLevel];
      }): Promise<{ success: boolean; mode: string; reason?: string }>;
    };
  };
}

/** The parts of `CopilotClient` the engine uses. */
export interface CopilotClientLike {
  start(): Promise<void>;
  stop(): Promise<unknown>;
  createSession(options: CreateSessionOptions): Promise<CopilotSessionLike>;
  resumeSession(
    sessionId: string,
    options: ResumeSessionOptions,
  ): Promise<CopilotSessionLike>;
}

export interface CopilotEngineOptions {
  /** Makes the SDK client; called once, on the first session. */
  client: () => CopilotClientLike;
  version: string;
}

/**
 * GitHub Copilot as an acp-core engine, on `@microsoft/copilot-sdk`.
 * All Copilot knowledge (event names, permission kinds, tool names, modes)
 * stays in this package; acp-core only sees `LeashEvent`s.
 */
export class CopilotEngine implements Engine {
  readonly info;
  private client?: Promise<CopilotClientLike>;

  constructor(private readonly options: CopilotEngineOptions) {
    this.info = {
      name: "leash-acp-copilot",
      title: "GitHub Copilot (AI Leash)",
      version: options.version,
    };
  }

  private started(): Promise<CopilotClientLike> {
    this.client ??= (async () => {
      const c = this.options.client();
      await c.start();
      return c;
    })();
    return this.client;
  }

  async createSession(setup: SessionSetup, host: SessionHost) {
    const client = await this.started();
    const s = new CopilotEngineSession(setup, host);
    s.attach(await client.createSession(s.sessionOptions()));
    return s;
  }

  async resumeSession(
    sessionId: string,
    setup: SessionSetup,
    host: SessionHost,
  ) {
    const client = await this.started();
    const s = new CopilotEngineSession(setup, host);
    // The SDK doesn't persist the system message: send it on every resume.
    s.attach(await client.resumeSession(sessionId, s.sessionOptions()));
    return s;
  }

  async dispose(): Promise<void> {
    const c = await this.client;
    await c?.stop();
  }
}

interface Turn {
  /** Events that arrived before `send()` returned the user message id. */
  buffer: SessionEvent[] | undefined;
  aborted: boolean;
  error?: string;
  /** Message/reasoning ids that streamed deltas, and what they streamed. */
  streamed: Map<string, string>;
  finish(end: TurnEnd): void;
}

export class CopilotEngineSession implements EngineSession {
  private session!: CopilotSessionLike;
  private level: PermissionLevel;
  private turn?: Turn;
  /** Calls not shown as tool calls (turn-end markers). */
  private readonly hidden = new Set<string>();
  /** Before/after text from write requests, for the call's final diff. */
  private readonly writes = new Map<string, FileTexts>();
  /** What each shell call printed so far. */
  private readonly shellText = new Map<string, string>();

  constructor(
    private readonly setup: SessionSetup,
    private readonly host: SessionHost,
  ) {
    this.level = setup.permissionLevel;
  }

  get sessionId(): string {
    return this.session.sessionId;
  }

  /** Options for both `createSession` and `resumeSession`. */
  sessionOptions(): CreateSessionOptions & ResumeSessionOptions {
    const servers = mcpServers(this.setup.mcpServers);
    return {
      workingDirectory: this.setup.cwd,
      ...(this.setup.systemPrompt
        ? {
            systemMessage: { mode: "append", content: this.setup.systemPrompt },
          }
        : {}),
      permissions: {
        mode: COPILOT_MODE[this.level],
        onRequest: this.onPermission,
      },
      events: { streaming: true, onEvent: (e) => this.onEvent(e) },
      // AI Leash's memory only (Q12): Copilot's own memory stays off.
      state: { memory: { enabled: false } },
      ...(servers ? { mcp: { servers } } : {}),
    };
  }

  attach(session: CopilotSessionLike): void {
    this.session = session;
    const r = session.permissionModeResult;
    if (r && !r.success)
      throw new Error(
        `Copilot refused permission mode ${COPILOT_MODE[this.level]}${r.reason ? `: ${r.reason}` : ""}`,
      );
  }

  async prompt(parts: PromptPart[]): Promise<TurnEnd> {
    const done = new Promise<TurnEnd>((resolve) => {
      this.turn = {
        buffer: [],
        aborted: false,
        streamed: new Map(),
        finish: (end) => {
          this.turn = undefined;
          resolve(end);
        },
      };
    });
    const turn = this.turn as Turn;
    let messageId: string;
    try {
      messageId = await this.session.send(toMessage(parts));
    } catch (err) {
      this.turn = undefined;
      throw err;
    }
    this.host.emit({ type: "user_message", messageId });
    const buffered = turn.buffer ?? [];
    turn.buffer = undefined;
    for (const e of buffered) this.handle(e, turn);
    return done;
  }

  async cancel(): Promise<void> {
    if (this.turn) await this.session.abort();
  }

  async setPermissionLevel(level: PermissionLevel): Promise<void> {
    const r = await this.session.rpc.permissions.setMode({
      mode: COPILOT_MODE[level],
    });
    if (!r.success)
      throw new Error(
        `Copilot refused permission mode ${COPILOT_MODE[level]}${r.reason ? `: ${r.reason}` : ""}`,
      );
    this.level = level;
  }

  async close(): Promise<void> {
    await this.session.disconnect();
  }

  private readonly onPermission: PermissionHandler = async (req, inv) => {
    if (this.level === "auto-review" && judgeApproves(inv))
      return { kind: "approve-once" };
    const c = toAsk(req, inv, this.setup.cwd);
    if (c.files?.length && req.toolCallId)
      this.writes.set(req.toolCallId, [
        ...(this.writes.get(req.toolCallId) ?? []),
        ...c.files,
      ]);
    return c.result(await this.host.requestPermission(c.ask));
  };

  /** Every SDK event; only the running turn's are mapped. */
  onEvent(e: SessionEvent): void {
    const turn = this.turn;
    if (!turn) return;
    if (turn.buffer) {
      turn.buffer.push(e);
      return;
    }
    this.handle(e, turn);
  }

  private emit(e: LeashEvent): void {
    this.host.emit(e);
  }

  private handle(e: SessionEvent, turn: Turn): void {
    // Sub-agent events carry their agent's id; they get their own mapping
    // (`subagent_update`) in Wave 6 and are left out until then.
    if ((e as { agentId?: string }).agentId) return;
    switch (e.type) {
      case "assistant.message_delta":
        this.stream(turn, "text", e.data.messageId, e.data.deltaContent);
        break;
      case "assistant.message":
        this.complete(turn, "text", e.data.messageId, e.data.content);
        break;
      case "assistant.reasoning_delta":
        this.stream(turn, "thinking", e.data.reasoningId, e.data.deltaContent);
        break;
      case "assistant.reasoning":
        this.complete(turn, "thinking", e.data.reasoningId, e.data.content);
        break;
      case "tool.execution_start": {
        const d = e.data;
        if (TURN_END_TOOLS.has(d.toolName)) {
          this.hidden.add(d.toolCallId);
          break;
        }
        const t = describeTool(d, this.setup.cwd);
        this.emit({
          type: "tool_start",
          toolCallId: d.toolCallId,
          title: t.title,
          kind: t.kind,
          name: d.toolName,
          ...(d.arguments !== undefined ? { rawInput: d.arguments } : {}),
          ...(t.locations ? { locations: t.locations } : {}),
        });
        break;
      }
      case "tool.shell_output":
        if (this.hidden.has(e.data.toolCallId)) break;
        this.shellText.set(
          e.data.toolCallId,
          (this.shellText.get(e.data.toolCallId) ?? "") + e.data.text,
        );
        this.emit({
          type: "tool_output",
          toolCallId: e.data.toolCallId,
          text: e.data.text,
        });
        break;
      case "tool.execution_progress":
        if (!this.hidden.has(e.data.toolCallId))
          this.emit({
            type: "tool_progress",
            toolCallId: e.data.toolCallId,
            message: e.data.progressMessage,
          });
        break;
      case "tool.execution_complete": {
        const d = e.data;
        if (this.hidden.delete(d.toolCallId)) break;
        const files = this.writes.get(d.toolCallId);
        const printed = this.shellText.get(d.toolCallId) ?? "";
        this.writes.delete(d.toolCallId);
        this.shellText.delete(d.toolCallId);
        this.emit({
          type: "tool_end",
          toolCallId: d.toolCallId,
          status: d.success ? "completed" : "failed",
          output: toolOutput(d, files, printed),
          ...(d.fileEdits?.length
            ? { locations: d.fileEdits.map((f) => f.path) }
            : {}),
        });
        break;
      }
      case "assistant.usage": {
        const d = e.data;
        this.emit({
          type: "usage",
          usage: {
            model: d.model,
            inputTokens: d.inputTokens ?? 0,
            outputTokens: d.outputTokens ?? 0,
            ...(d.cacheReadTokens !== undefined
              ? { cacheReadTokens: d.cacheReadTokens }
              : {}),
            ...(d.cacheWriteTokens !== undefined
              ? { cacheWriteTokens: d.cacheWriteTokens }
              : {}),
            ...(d.reasoningTokens !== undefined
              ? { reasoningTokens: d.reasoningTokens }
              : {}),
            ...(d.duration !== undefined ? { durationMs: d.duration } : {}),
            ...(d.timeToFirstTokenMs !== undefined
              ? { timeToFirstTokenMs: d.timeToFirstTokenMs }
              : {}),
            // `cost` is the premium-request multiplier, not money.
            ...(d.cost !== undefined
              ? {
                  billing: {
                    kind: "premium_request_multiplier",
                    value: d.cost,
                  },
                }
              : {}),
            source: "copilot:assistant.usage",
          },
        });
        break;
      }
      case "session.usage_info":
        this.emit({
          type: "context",
          used: e.data.currentTokens,
          size: e.data.tokenLimit,
        });
        break;
      case "session.info":
        // What `copilot --acp` sends as untagged "Info: …" reply text.
        this.emit({
          type: "notice",
          severity: "info",
          title: e.data.message,
          ...(e.data.tip ? { description: e.data.tip } : {}),
        });
        break;
      case "session.warning":
        this.emit({
          type: "notice",
          severity: "warning",
          title: e.data.message,
        });
        break;
      case "session.error":
        turn.error = e.data.message;
        this.emit({ type: "notice", severity: "error", title: e.data.message });
        break;
      case "abort":
        turn.aborted = true;
        break;
      case "session.idle":
        turn.finish(
          turn.aborted || e.data.aborted
            ? { stopReason: "cancelled" }
            : turn.error
              ? { stopReason: "error", message: turn.error }
              : { stopReason: "end_turn" },
        );
        break;
    }
  }

  /** A streamed chunk of reply or reasoning text. */
  private stream(
    turn: Turn,
    type: "text" | "thinking",
    id: string,
    text: string,
  ): void {
    if (!text) return;
    turn.streamed.set(id, (turn.streamed.get(id) ?? "") + text);
    this.emit({ type, messageId: id, text });
  }

  /**
   * The full text of a message. With streaming on it repeats the deltas, so
   * only what they didn't cover is sent; with streaming off it's the text.
   */
  private complete(
    turn: Turn,
    type: "text" | "thinking",
    id: string,
    full: string,
  ): void {
    const seen = turn.streamed.get(id) ?? "";
    const rest = full.startsWith(seen) ? full.slice(seen.length) : "";
    turn.streamed.set(id, full);
    if (rest) this.emit({ type, messageId: id, text: rest });
  }
}

type CompleteData = Extract<
  SessionEvent,
  { type: "tool.execution_complete" }
>["data"];

/** A finished call's result: the error, the diff, or the text the model got. */
function toolOutput(
  d: CompleteData,
  files: FileTexts | undefined,
  printed: string,
): ToolOutput[] {
  if (!d.success) {
    const text = d.error?.message ?? d.result?.content ?? "Failed";
    return [{ type: "text", text }];
  }
  const r = d.result;
  if (d.fileEdits?.length) {
    const patch = r?.detailedContent?.trim();
    return [
      {
        type: "diff",
        changes: d.fileEdits.map((f) => ({
          path: f.path,
          operation:
            f.kind === "create"
              ? "add"
              : f.kind === "delete"
                ? "delete"
                : "modify",
        })),
        ...(patch?.startsWith("diff --git") ? { patch } : {}),
        ...(files?.length ? { files } : {}),
      },
      ...(r?.content ? [{ type: "text" as const, text: r.content }] : []),
    ];
  }
  const exit = r?.contents?.find((c) => c.type === "shell_exit");
  if (exit?.type === "shell_exit") {
    // What the shell printed (streamed as `tool_output`), not the model's
    // view of it ("<shellId: 0 completed with exit code 0>").
    const code = `Exited with code ${exit.exitCode}`;
    if (!printed) return [{ type: "text", text: code }];
    return [
      {
        type: "text",
        text: exit.exitCode === 0 ? printed : `${printed.trimEnd()}\n${code}`,
      },
    ];
  }
  return r?.content ? [{ type: "text", text: r.content }] : [];
}

function toMessage(parts: PromptPart[]): MessageOptions {
  const text: string[] = [];
  const attachments: NonNullable<MessageOptions["attachments"]> = [];
  for (const p of parts) {
    if (p.type === "text") text.push(p.text);
    else if (p.type === "embedded") text.push(`<${p.uri}>\n${p.text}`);
    else
      attachments.push({
        type: "file",
        path: p.path,
        ...(p.name ? { displayName: p.name } : {}),
      });
  }
  return {
    prompt: text.join("\n\n"),
    ...(attachments.length ? { attachments } : {}),
  };
}

function mcpServers(
  specs: McpServerSpec[],
): Record<string, MCPServerConfig> | undefined {
  if (!specs.length) return undefined;
  const out: Record<string, MCPServerConfig> = {};
  for (const s of specs)
    out[s.name] =
      s.type === "stdio"
        ? {
            type: "stdio",
            command: s.command,
            args: s.args,
            env: s.env,
            tools: ["*"],
          }
        : { type: "http", url: s.url, headers: s.headers, tools: ["*"] };
  return out;
}
