import { isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import * as acp1 from "@agentclientprotocol/sdk";
import * as acp2 from "@agentclientprotocol/sdk/experimental/v2/unstable";
import type {
  Engine,
  EngineSession,
  LeashEvent,
  McpServerSpec,
  PermissionAsk,
  PermissionDecision,
  PromptPart,
  SessionHost,
  SessionSetup,
  TurnEnd,
} from "./engine.js";
import {
  clientSupports,
  extensionAdvertisement,
  LEDGER_NOTIFICATION,
} from "./extension.js";
import {
  permissionToolCall,
  permissionToolCallContentV1,
  permissionToolCallContentV2,
  SessionMapper,
} from "./mapping.js";
import {
  DEFAULT_PERMISSION_LEVEL,
  isPermissionLevel,
  PERMISSION_LEVEL_CONFIG_ID,
  type PermissionLevel,
  permissionLevelSelect,
} from "./permission-levels.js";

type Proto = 1 | 2;

/** Minimal shape both SDK versions' `AgentContext` share. */
interface Peer {
  notify(method: string, params?: unknown): Promise<void>;
  request<R = unknown>(method: string, params?: unknown): Promise<R>;
}

/** Our permission option ids (our own, not the vendor's). */
const OPTION = {
  allowOnce: "allow-once",
  allowAlways: "allow-always",
  reject: "reject-once",
} as const;

/**
 * One session as one connection sees it: the engine's session, the mapping
 * state, and a single ordered outbox so updates, permission requests and
 * extension notifications reach the client in the order they happened.
 */
class LiveSession {
  readonly mapper = new SessionMapper();
  level: PermissionLevel;
  engineSession!: EngineSession;
  /** Prompts wait here while the previous turn runs (v2 holds, not rejects). */
  private turnQueue: Promise<void> = Promise.resolve();
  private outbox: Promise<void>;
  private bound!: () => void;
  private sessionId = "";
  /** Resolves when the running turn's `user_message` has been sent. */
  private accepted?: (messageId: string) => void;
  /** The running turn's prompt, echoed back as the v2 `user_message`. */
  private promptBlocks: acp2.ContentBlock[] = [];

  constructor(
    private readonly proto: Proto,
    private readonly peer: Peer,
    private readonly ledger: boolean,
    level: PermissionLevel,
  ) {
    this.level = level;
    // Nothing goes out before the session id is known.
    this.outbox = new Promise((r) => {
      this.bound = r;
    });
  }

  bind(session: EngineSession): void {
    this.engineSession = session;
    this.sessionId = session.sessionId;
    this.bound();
  }

  readonly host: SessionHost = {
    emit: (event) => {
      this.enqueue(() => this.deliver(event));
    },
    requestPermission: async (ask) => {
      // Behind everything already emitted (the tool call it's about).
      await this.enqueue(async () => {});
      return this.askClient(ask);
    },
  };

  private enqueue(job: () => Promise<void>): Promise<void> {
    const next = this.outbox.then(job).catch((err: unknown) => {
      process.emitWarning(`acp-core: failed to send an update: ${String(err)}`);
    });
    this.outbox = next;
    return next;
  }

  private async update(
    update: acp1.SessionUpdate | acp2.SessionUpdate,
  ): Promise<void> {
    await this.peer.notify("session/update", {
      sessionId: this.sessionId,
      update,
    });
  }

  private async deliver(event: LeashEvent): Promise<void> {
    if (event.type === "user_message") {
      if (this.proto === 2) {
        await this.update({
          sessionUpdate: "user_message",
          messageId: event.messageId,
          content: this.promptBlocks,
        });
        await this.update({ sessionUpdate: "state_update", state: "running" });
      }
      this.accepted?.(event.messageId);
      this.accepted = undefined;
      return;
    }
    if (event.type === "usage") {
      this.mapper.addUsage(event.usage);
      if (this.ledger)
        await this.peer.notify(LEDGER_NOTIFICATION, {
          sessionId: this.sessionId,
          ...event.usage,
        });
      return;
    }
    const updates =
      this.proto === 2 ? this.mapper.toV2(event) : this.mapper.toV1(event);
    for (const u of updates) await this.update(u);
  }

  private async askClient(ask: PermissionAsk): Promise<PermissionDecision> {
    const options = [
      { optionId: OPTION.allowOnce, name: "Allow once", kind: "allow_once" },
      ...(ask.allowAlwaysLabel
        ? [
            {
              optionId: OPTION.allowAlways,
              name: ask.allowAlwaysLabel,
              kind: "allow_always",
            },
          ]
        : []),
      { optionId: OPTION.reject, name: "Reject", kind: "reject_once" },
    ];
    const toolCall = permissionToolCall(ask);
    let response: { outcome: { outcome: string; optionId?: string } };
    try {
      if (this.proto === 2) {
        const content = permissionToolCallContentV2(ask);
        const subject =
          ask.subject.type === "command"
            ? {
                type: "command",
                command: ask.subject.command,
                cwd: ask.subject.cwd,
                ...(ask.toolCallId ? { toolCallId: ask.toolCallId } : {}),
              }
            : {
                type: "tool_call",
                toolCall: { ...toolCall, ...(content ? { content } : {}) },
              };
        response = await this.peer.request("session/request_permission", {
          sessionId: this.sessionId,
          title: ask.title,
          ...(ask.description ? { description: ask.description } : {}),
          subject,
          options,
        });
      } else {
        const content = permissionToolCallContentV1(ask);
        response = await this.peer.request("session/request_permission", {
          sessionId: this.sessionId,
          toolCall: {
            ...toolCall,
            title: ask.title,
            ...(content ? { content } : {}),
          },
          options,
        });
      }
    } catch {
      // A failed request never approves.
      return "reject";
    }
    const o = response.outcome;
    if (o.outcome === "cancelled") return "cancelled";
    if (o.outcome !== "selected") return "reject";
    if (o.optionId === OPTION.allowOnce) return "allow_once";
    if (o.optionId === OPTION.allowAlways && ask.allowAlwaysLabel)
      return "allow_always";
    return "reject";
  }

  /**
   * Run one prompt. Resolves with the user message id once the prompt is in
   * the conversation; `done` settles when the turn is over and its final
   * updates are out.
   */
  async prompt(
    blocks: acp2.ContentBlock[] | acp1.ContentBlock[],
  ): Promise<{ messageId: string; done: Promise<TurnEnd> }> {
    const previous = this.turnQueue;
    let release!: () => void;
    this.turnQueue = new Promise((r) => {
      release = r;
    });
    await previous;
    this.mapper.startTurn();
    this.promptBlocks = blocks as acp2.ContentBlock[];
    const accepted = new Promise<string>((r) => {
      this.accepted = r;
    });
    const turn = this.engineSession.prompt(toPromptParts(blocks)).catch(
      (err: unknown): TurnEnd => ({
        stopReason: "error",
        message: err instanceof Error ? err.message : String(err),
      }),
    );
    const done = turn.then(async (end) => {
      // Inside the outbox, after everything the turn emitted: only calls
      // still open then get closed, and totals include every usage event.
      await this.enqueue(async () => {
        const left = this.mapper.closeOpenTools(
          end.stopReason === "cancelled" ? "cancelled" : "failed",
        );
        for (const e of left) await this.deliver(e);
        if (this.proto !== 2) return;
        const usage = this.mapper.turnTotals();
        await this.update({
          sessionUpdate: "state_update",
          state: "idle",
          ...(end.stopReason === "error"
            ? {
                stopReason: "error",
                error: { code: -32603, message: end.message },
              }
            : { stopReason: end.stopReason }),
          ...(usage ? { usage } : {}),
        } as acp2.SessionUpdate);
      });
      this.accepted = undefined;
      release();
      return end;
    });
    const first = await Promise.race([
      accepted.then((id) => ({ id })),
      done.then((end) => ({ end })),
    ]);
    if ("end" in first) {
      // The engine ended the turn without accepting the prompt.
      throw acp2.RequestError.internalError(
        undefined,
        first.end.stopReason === "error"
          ? first.end.message
          : `Turn ended before the prompt was accepted (${first.end.stopReason})`,
      );
    }
    return { messageId: first.id, done };
  }
}

/** Turns ACP content blocks into the engine's prompt parts. */
export function toPromptParts(
  blocks: readonly (acp2.ContentBlock | acp1.ContentBlock)[],
): PromptPart[] {
  const parts: PromptPart[] = [];
  for (const raw of blocks) {
    // Both versions' unions carry unknown variants; read the fields we know.
    const b = raw as {
      type: string;
      text?: string;
      uri?: string;
      name?: string;
      resource?: { uri: string; text?: string };
    };
    if (b.type === "text" && typeof b.text === "string")
      parts.push({ type: "text", text: b.text });
    else if (b.type === "resource_link" && b.uri) {
      if (b.uri.startsWith("file:"))
        parts.push({ type: "file", path: fileURLToPath(b.uri), name: b.name });
      else parts.push({ type: "text", text: b.uri });
    } else if (b.type === "resource" && typeof b.resource?.text === "string") {
      parts.push({
        type: "embedded",
        uri: b.resource.uri,
        text: b.resource.text,
      });
    }
    // Images and audio aren't advertised, so clients don't send them.
  }
  return parts;
}

function systemPromptText(
  sp: { mode: string; content: readonly { type: string }[] } | null | undefined,
): string | undefined {
  if (!sp) return undefined;
  if (sp.mode !== "append")
    throw acp2.RequestError.invalidParams(
      { mode: sp.mode },
      "Only systemPrompt mode `append` is supported",
    );
  const text = sp.content
    .filter((c): c is { type: "text"; text: string } => c.type === "text")
    .map((c) => c.text)
    .join("\n\n");
  return text || undefined;
}

function mcpSpecs(servers: readonly unknown[] | undefined): McpServerSpec[] {
  const out: McpServerSpec[] = [];
  for (const raw of servers ?? []) {
    const s = raw as {
      type?: string;
      name: string;
      command?: string;
      args?: string[];
      env?: { name: string; value: string }[];
      url?: string;
      headers?: { name: string; value: string }[];
    };
    const pairs = (xs?: { name: string; value: string }[]) =>
      Object.fromEntries((xs ?? []).map((x) => [x.name, x.value]));
    if ((s.type === undefined || s.type === "stdio") && s.command)
      out.push({
        type: "stdio",
        name: s.name,
        command: s.command,
        args: s.args ?? [],
        env: pairs(s.env),
      });
    else if (s.type === "http" && s.url)
      out.push({
        type: "http",
        name: s.name,
        url: s.url,
        headers: pairs(s.headers),
      });
  }
  return out;
}

function checkCwd(cwd: string): void {
  // The SDK's schema doesn't check this (acp-v2 findings), so we do.
  if (!isAbsolute(cwd))
    throw acp2.RequestError.invalidParams({ cwd }, "cwd must be absolute");
}

function initialLevel(
  options: readonly { configId: string; value?: unknown }[] | undefined,
): PermissionLevel {
  const opt = options?.find((o) => o.configId === PERMISSION_LEVEL_CONFIG_ID);
  if (opt === undefined) return DEFAULT_PERMISSION_LEVEL;
  if (!isPermissionLevel(opt.value))
    throw acp2.RequestError.invalidParams(
      { configId: opt.configId, value: opt.value },
      "Unknown permission level",
    );
  return opt.value;
}

/** Per-connection state shared by the v1 and v2 handler sets. */
class Connection {
  readonly sessions = new Map<string, LiveSession>();
  ledger = false;

  constructor(
    readonly engine: Engine,
    readonly proto: Proto,
  ) {}

  get(sessionId: string): LiveSession {
    const s = this.sessions.get(sessionId);
    if (!s) throw acp2.RequestError.sessionNotFound(sessionId);
    return s;
  }

  async open(
    peer: Peer,
    setup: Omit<SessionSetup, "permissionLevel">,
    level: PermissionLevel,
    resumeId?: string,
  ): Promise<LiveSession> {
    const live = new LiveSession(this.proto, peer, this.ledger, level);
    const full = { ...setup, permissionLevel: level };
    let session: EngineSession;
    if (resumeId) {
      if (!this.engine.resumeSession)
        throw acp2.RequestError.methodNotFound("session/resume");
      session = await this.engine.resumeSession(resumeId, full, live.host);
    } else {
      session = await this.engine.createSession(full, live.host);
    }
    live.bind(session);
    this.sessions.set(session.sessionId, live);
    return live;
  }

  async setLevel(sessionId: string, configId: string, value: unknown) {
    const live = this.get(sessionId);
    if (configId !== PERMISSION_LEVEL_CONFIG_ID)
      throw acp2.RequestError.invalidParams(
        { configId },
        "Unknown config option",
      );
    if (!isPermissionLevel(value))
      throw acp2.RequestError.invalidParams(
        { value },
        "Unknown permission level",
      );
    await live.engineSession.setPermissionLevel(value);
    live.level = value;
    return live;
  }

  async close(sessionId: string): Promise<void> {
    const live = this.sessions.get(sessionId);
    if (!live) return;
    this.sessions.delete(sessionId);
    await live.engineSession.close();
  }
}

function v2ConfigOptions(level: PermissionLevel): acp2.SessionConfigOption[] {
  return [
    { configId: PERMISSION_LEVEL_CONFIG_ID, ...permissionLevelSelect(level) },
  ];
}

function v1ConfigOptions(level: PermissionLevel): acp1.SessionConfigOption[] {
  return [{ id: PERMISSION_LEVEL_CONFIG_ID, ...permissionLevelSelect(level) }];
}

function v2App(engine: Engine) {
  const conn = new Connection(engine, 2);
  return acp2
    .agent()
    .onRequest("initialize", ({ params }) => {
      conn.ledger = clientSupports(params.capabilities?._meta, "ledger");
      return {
        protocolVersion: acp2.PROTOCOL_VERSION,
        info: engine.info,
        capabilities: {
          session: {
            systemPrompt: {},
            prompt: { embeddedContext: {} },
          },
          _meta: extensionAdvertisement(),
        },
      };
    })
    .onRequest("session/new", async ({ params, client }) => {
      checkCwd(params.cwd);
      const live = await conn.open(
        client,
        {
          cwd: params.cwd,
          systemPrompt: systemPromptText(params.systemPrompt),
          mcpServers: mcpSpecs(params.mcpServers),
        },
        initialLevel(params.configOptions),
      );
      return {
        sessionId: live.engineSession.sessionId,
        configOptions: v2ConfigOptions(live.level),
      };
    })
    .onRequest("session/resume", async ({ params, client }) => {
      checkCwd(params.cwd);
      await conn.close(params.sessionId);
      const live = await conn.open(
        client,
        {
          cwd: params.cwd,
          systemPrompt: systemPromptText(params.systemPrompt),
          mcpServers: mcpSpecs(params.mcpServers),
        },
        initialLevel(params.configOptions),
        params.sessionId,
      );
      // The client owns the history (adapters are stateless), so there is
      // nothing to replay: say so straight away.
      if (params.replayFrom)
        await client.notify("session/update", {
          sessionId: params.sessionId,
          update: { sessionUpdate: "replay_complete" },
        });
      return { configOptions: v2ConfigOptions(live.level) };
    })
    .onRequest("session/prompt", async ({ params }) => {
      const { messageId } = await conn
        .get(params.sessionId)
        .prompt(params.prompt);
      return { messageId };
    })
    .onNotification("session/cancel", async ({ params }) => {
      await conn.sessions.get(params.sessionId)?.engineSession.cancel();
    })
    .onRequest("session/set_config_option", async ({ params }) => {
      const live = await conn.setLevel(
        params.sessionId,
        params.configId,
        params.value,
      );
      return { configOptions: v2ConfigOptions(live.level) };
    })
    .onRequest("session/close", async ({ params }) => {
      await conn.close(params.sessionId);
      return {};
    });
}

function v1App(engine: Engine) {
  const conn = new Connection(engine, 1);
  return acp1
    .agent()
    .onRequest("initialize", ({ params }) => {
      conn.ledger = clientSupports(params.clientCapabilities?._meta, "ledger");
      return {
        protocolVersion: acp1.PROTOCOL_VERSION,
        agentInfo: engine.info,
        agentCapabilities: {
          promptCapabilities: { embeddedContext: true },
          sessionCapabilities: { systemPrompt: {}, close: {} },
          _meta: extensionAdvertisement(),
        },
        authMethods: [],
      };
    })
    .onRequest("session/new", async ({ params, client }) => {
      checkCwd(params.cwd);
      const live = await conn.open(
        client,
        {
          cwd: params.cwd,
          systemPrompt: systemPromptText(params.systemPrompt),
          mcpServers: mcpSpecs(params.mcpServers),
        },
        DEFAULT_PERMISSION_LEVEL,
      );
      return {
        sessionId: live.engineSession.sessionId,
        configOptions: v1ConfigOptions(live.level),
      };
    })
    .onRequest("session/prompt", async ({ params }) => {
      const { done } = await conn.get(params.sessionId).prompt(params.prompt);
      const end = await done;
      if (end.stopReason === "error")
        // v1 has no error stop reason: fail the request instead.
        throw acp1.RequestError.internalError(undefined, end.message);
      return { stopReason: end.stopReason };
    })
    .onNotification("session/cancel", async ({ params }) => {
      await conn.sessions.get(params.sessionId)?.engineSession.cancel();
    })
    .onRequest("session/set_config_option", async ({ params }) => {
      const live = await conn.setLevel(
        params.sessionId,
        params.configId,
        "value" in params ? params.value : undefined,
      );
      return { configOptions: v1ConfigOptions(live.level) };
    })
    .onRequest("session/close", async ({ params }) => {
      await conn.close(params.sessionId);
      return {};
    });
}

/** Builds a fresh app (and so fresh per-connection state) for each connection. */
function perConnection(
  build: () => { connect(stream: acp2.Stream, options?: unknown): unknown },
): acp2.AgentConnector {
  return {
    connect: (stream, options) => build().connect(stream, options),
  };
}

/**
 * An ACP agent for `engine`: v2 (Preview) for clients that ask for it, v1 for
 * everyone else, picked per connection by the SDK's protocol router. The
 * router doesn't translate between versions, so each version has its own
 * handlers over the same engine and mapping state.
 */
export function createAgent(engine: Engine): acp2.AgentProtocolRouter {
  return acp2
    .agentProtocolRouter()
    .withV1(perConnection(() => v1App(engine)))
    .withV2(perConnection(() => v2App(engine)));
}
