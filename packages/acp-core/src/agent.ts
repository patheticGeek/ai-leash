import { isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import * as acp1 from "@agentclientprotocol/sdk";
import * as acp2 from "@agentclientprotocol/sdk/experimental/v2/unstable";
import { permissionLevelOption, toV1Options, toV2Options } from "./config.js";
import {
  type ConfigSelect,
  type ElicitationAnswer,
  type ElicitationAsk,
  type Engine,
  type EngineSession,
  type HistoryEntry,
  InvalidParamsError,
  type LeashEvent,
  type McpServerSpec,
  type PermissionAnswer,
  type PermissionAsk,
  type PermissionDecision,
  type PromptPart,
  type QuotaPool,
  type SessionHost,
  type SessionSetup,
  type TurnEnd,
} from "./engine.js";
import {
  CONFIG_PREVIEW_METHOD,
  clientSupports,
  EXT_NAMESPACE,
  extensionAdvertisement,
  HISTORY_BOUNDARIES_METHOD,
  HISTORY_FORK_METHOD,
  LEDGER_NOTIFICATION,
  PERMISSION_FEEDBACK_FIELD,
  setupMeta,
} from "./extension.js";
import {
  permissionToolCall,
  permissionToolCallContentV1,
  permissionToolCallContentV2,
  SessionMapper,
  toV2Commands,
} from "./mapping.js";
import {
  DEFAULT_PERMISSION_LEVEL,
  isPermissionLevel,
  PERMISSION_LEVEL_CONFIG_ID,
  type PermissionLevel,
} from "./permission-levels.js";
import {
  type AgentProfile,
  DEFAULT_PROFILE,
  offersProfile,
  PLANNER_PROFILE,
  PROFILE_CONFIG_ID,
  type ProfileSelection,
  parseProfiles,
  profileOption,
  selectionFor,
} from "./profiles.js";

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
  /** The `agent` option's value (engines with profiles). */
  profile = DEFAULT_PROFILE;
  /** The profile to go back to when plan mode ends. */
  private beforePlanner?: string;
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
  /** Sub-agents announced to the client: engine id → child session. */
  private readonly children = new Map<
    string,
    { sessionId: string; mapper: SessionMapper; running: boolean }
  >();

  constructor(
    private readonly proto: Proto,
    private readonly peer: Peer,
    private readonly ledger: boolean,
    private readonly canElicit: boolean,
    level: PermissionLevel,
    /** Where `quota` events go (connection-wide, not per session). */
    private readonly onQuota: (pools: QuotaPool[]) => Promise<void>,
    /** The client's profiles, when the engine applies them; else undefined. */
    readonly profiles: AgentProfile[] | undefined,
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
      return (await this.askClient(ask)).decision;
    },
    askPermission: async (ask) => {
      await this.enqueue(async () => {});
      return this.askClient(ask);
    },
    elicit: async (ask) => {
      await this.enqueue(async () => {});
      return this.elicitClient(ask);
    },
    configChanged: () => this.sendOptions(),
    permissionLevelChanged: (level) => {
      this.level = level;
      this.sendOptions();
    },
    planModeChanged: (planning) => this.planModeChanged(planning),
  };

  /** What selecting `value` from the current profile applies. */
  selectionFor(value: string): ProfileSelection {
    const from =
      this.profile === PLANNER_PROFILE ? this.beforePlanner : this.profile;
    return selectionFor(value, this.profiles ?? [], from);
  }

  /** Selects `value` (already applied by the engine). */
  selectProfile(value: string): void {
    if (value === PLANNER_PROFILE) {
      if (this.profile !== PLANNER_PROFILE) this.beforePlanner = this.profile;
    } else this.beforePlanner = undefined;
    this.profile = value;
  }

  /**
   * The vendor entered plan mode (Planner shows, the profile stays applied)
   * or left it (back to the profile from before, applied again: the user
   * may have picked Planner from it).
   */
  private planModeChanged(planning: boolean): void {
    if (!this.profiles) return;
    if (planning) {
      if (this.profile === PLANNER_PROFILE) return;
      this.selectProfile(PLANNER_PROFILE);
      this.sendOptions();
      return;
    }
    if (this.profile !== PLANNER_PROFILE) return;
    const back = this.beforePlanner ?? DEFAULT_PROFILE;
    const selection = this.selectionFor(back);
    this.selectProfile(back);
    this.sendOptions();
    const set = this.engineSession?.setProfile?.bind(this.engineSession);
    set?.(selection).catch((err: unknown) => {
      process.emitWarning(
        `acp-core: couldn't apply the ${back} profile after plan mode: ${String(err)}`,
      );
    });
  }

  private sendOptions(): void {
    this.enqueue(() =>
      this.update({
        sessionUpdate: "config_option_update",
        configOptions:
          this.proto === 2
            ? toV2Options(this.configOptions())
            : (toV1Options(this.configOptions()) as never),
      } as acp2.SessionUpdate),
    );
  }

  /**
   * Every option the session has: the permission level, the profile (when
   * the engine applies them), then the engine's.
   */
  configOptions(): ConfigSelect[] {
    return [
      permissionLevelOption(this.level),
      ...(this.profiles ? [profileOption(this.profiles, this.profile)] : []),
      ...(this.engineSession.configOptions?.() ?? []),
    ];
  }

  private enqueue(job: () => Promise<void>): Promise<void> {
    const next = this.outbox.then(job).catch((err: unknown) => {
      process.emitWarning(`acp-core: failed to send an update: ${String(err)}`);
    });
    this.outbox = next;
    return next;
  }

  private async update(
    update: acp1.SessionUpdate | acp2.SessionUpdate,
    sessionId = this.sessionId,
  ): Promise<void> {
    await this.peer.notify("session/update", { sessionId, update });
  }

  /**
   * A sub-agent as an ACP v2 child session: announced on the parent with
   * `subagent_update` before anything is sent on the child's id, its state
   * mirrored on both (the spec asks for both).
   */
  private async subagent(
    e: Extract<LeashEvent, { type: "subagent" }>,
  ): Promise<void> {
    const child = await this.child(e.subagentId, e.title, e.description);
    const running = e.state === "running";
    if (child.running === running && !e.title && !e.description) return;
    child.running = running;
    if (!running)
      // A finished sub-agent leaves no spinner behind.
      for (const end of child.mapper.closeOpenTools(
        e.stopReason === "cancelled" ? "cancelled" : "failed",
      ))
        for (const u of child.mapper.toV2(end))
          await this.update(u, child.sessionId);
    const state = running
      ? { state: "running" as const }
      : e.stopReason === "error"
        ? {
            state: "idle" as const,
            stopReason: "error" as const,
            error: { code: -32603, message: e.error ?? "Sub-agent failed" },
          }
        : { state: "idle" as const, stopReason: e.stopReason ?? "end_turn" };
    await this.update({
      sessionUpdate: "subagent_update",
      sessionId: child.sessionId,
      ...(e.title ? { title: e.title } : {}),
      ...(e.description ? { description: e.description } : {}),
      state,
    } as acp2.SessionUpdate);
    await this.update(
      { sessionUpdate: "state_update", ...state } as acp2.SessionUpdate,
      child.sessionId,
    );
  }

  private async child(
    subagentId: string,
    title?: string,
    description?: string,
  ) {
    let child = this.children.get(subagentId);
    if (child) return child;
    child = {
      // Opaque to clients; unique per parent session and sub-agent.
      sessionId: `${this.sessionId}/subagent/${subagentId}`,
      mapper: new SessionMapper(),
      running: false,
    };
    this.children.set(subagentId, child);
    await this.update({
      sessionUpdate: "subagent_update",
      sessionId: child.sessionId,
      title: title ?? "Sub-agent",
      ...(description ? { description } : {}),
    } as acp2.SessionUpdate);
    return child;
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
    if (event.type === "own_turn") {
      if (this.proto !== 2) return;
      if (event.state === "running") {
        this.mapper.startTurn();
        await this.update({ sessionUpdate: "state_update", state: "running" });
        return;
      }
      // As a prompt's turn ends (`prompt`): calls still open are closed.
      for (const e of this.mapper.closeOpenTools("failed"))
        await this.deliver(e);
      const usage = this.mapper.turnTotals();
      await this.update({
        sessionUpdate: "state_update",
        state: "idle",
        stopReason: "end_turn",
        ...(usage ? { usage } : {}),
      } as acp2.SessionUpdate);
      return;
    }
    if (event.type === "quota") {
      await this.onQuota(event.pools);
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
    if (this.proto === 2 && event.type === "subagent") {
      await this.subagent(event);
      return;
    }
    if (this.proto === 2 && event.type === "subagent_event") {
      const child = await this.child(event.subagentId);
      for (const u of child.mapper.toV2(event.event))
        await this.update(u, child.sessionId);
      return;
    }
    const updates =
      this.proto === 2 ? this.mapper.toV2(event) : this.mapper.toV1(event);
    for (const u of updates) await this.update(u);
  }

  private async elicitClient(ask: ElicitationAsk): Promise<ElicitationAnswer> {
    // A client that can't show forms is never asked: the question is
    // dismissed, not answered for the user.
    if (!this.canElicit) return { action: "cancel" };
    try {
      const r = await this.peer.request<{
        action: string;
        content?: Record<string, unknown> | null;
      }>("elicitation/create", {
        sessionId: this.sessionId,
        ...(ask.toolCallId ? { toolCallId: ask.toolCallId } : {}),
        mode: "form",
        message: ask.message,
        requestedSchema: ask.requestedSchema,
      });
      if (r.action === "accept")
        return { action: "accept", content: r.content ?? {} };
      if (r.action === "decline") return { action: "decline" };
      return { action: "cancel" };
    } catch {
      return { action: "cancel" };
    }
  }

  private async askClient(ask: PermissionAsk): Promise<PermissionAnswer> {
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
    let response: {
      outcome: {
        outcome: string;
        optionId?: string;
        _meta?: Record<string, unknown>;
      };
    };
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
      return { decision: "reject" };
    }
    const o = response.outcome;
    if (o.outcome === "cancelled") return { decision: "cancelled" };
    if (o.outcome !== "selected") return { decision: "reject" };
    const ours = o._meta?.[EXT_NAMESPACE] as
      | Record<string, unknown>
      | undefined;
    const said = ours?.[PERMISSION_FEEDBACK_FIELD];
    const feedback =
      typeof said === "string" && said.trim() ? said.trim() : undefined;
    const decision: PermissionDecision =
      o.optionId === OPTION.allowOnce
        ? "allow_once"
        : o.optionId === OPTION.allowAlways && ask.allowAlwaysLabel
          ? "allow_always"
          : "reject";
    return feedback ? { decision, feedback } : { decision };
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
        const status = end.stopReason === "cancelled" ? "cancelled" : "failed";
        for (const e of this.mapper.closeOpenTools(status))
          await this.deliver(e);
        if (this.proto === 2)
          for (const c of this.children.values())
            for (const e of c.mapper.closeOpenTools(status))
              for (const u of c.mapper.toV2(e))
                await this.update(u, c.sessionId);
        if (this.proto !== 2) return;
        const usage = this.mapper.turnTotals();
        await this.update({
          sessionUpdate: "state_update",
          state: "idle",
          ...(end.stopReason === "error"
            ? {
                stopReason: "error",
                error: {
                  code: -32603,
                  message: end.message,
                  ...(end.data ? { data: end.data } : {}),
                },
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
        first.end.stopReason === "error" ? first.end.data : undefined,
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
      data?: string;
      mimeType?: string;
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
    } else if (
      b.type === "image" &&
      typeof b.data === "string" &&
      typeof b.mimeType === "string"
    ) {
      parts.push({
        type: "image",
        data: b.data,
        mimeType: b.mimeType,
        ...(b.uri ? { uri: b.uri } : {}),
      });
    }
    // Audio isn't advertised, so clients don't send it; images only when
    // the engine takes them.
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

/**
 * Initial config picks from `session/new` (v2 `configOptions`): the
 * permission level, the profile (`agent`, when the engine applies them),
 * and everything else for the engine.
 */
function initialPicks(
  options: readonly { configId: string; value?: unknown }[] | undefined,
  profiles?: readonly AgentProfile[],
): {
  level: PermissionLevel;
  profile: string;
  picks: Record<string, string>;
} {
  let level: PermissionLevel = DEFAULT_PERMISSION_LEVEL;
  let profile = DEFAULT_PROFILE;
  const picks: Record<string, string> = {};
  for (const o of options ?? []) {
    if (o.configId === PERMISSION_LEVEL_CONFIG_ID) {
      // An initial value this agent doesn't offer (a pick remembered from
      // another agent) is ignored, leaving the default, Ask first: an
      // initial pick is a preference, and the session starts without it.
      if (isPermissionLevel(o.value)) level = o.value;
    } else if (profiles && o.configId === PROFILE_CONFIG_ID) {
      // Likewise a profile that is gone (deleted, renamed): Default.
      if (typeof o.value === "string" && offersProfile(o.value, profiles))
        profile = o.value;
    } else if (typeof o.value === "string") picks[o.configId] = o.value;
    else
      throw acp2.RequestError.invalidParams(
        { configId: o.configId, value: o.value },
        "Config values must be ids",
      );
  }
  return { level, profile, picks };
}

/** Our `session/new` `_meta` fields as `SessionSetup` fields. */
function setupFromMeta(
  meta: Record<string, unknown> | null | undefined,
  engine: Engine,
  allowSeed: boolean,
): Pick<
  SessionSetup,
  | "projectInstructionsInPrompt"
  | "clientSubAgents"
  | "clientMessaging"
  | "seedHistory"
  | "profiles"
> {
  const m = setupMeta(meta);
  const seed = m.seedHistory?.length ? m.seedHistory : undefined;
  if (seed && !(allowSeed && engine.history && engine.history.seeds !== false))
    throw acp2.RequestError.invalidParams(
      { seedHistory: seed.length },
      "This agent can't seed a session with history",
    );
  return {
    ...(m.systemPromptIncludes?.includes("projectInstructions")
      ? { projectInstructionsInPrompt: true }
      : {}),
    ...(m.clientProvides?.includes("subAgents")
      ? { clientSubAgents: true }
      : {}),
    ...(m.clientProvides?.includes("messaging")
      ? { clientMessaging: true }
      : {}),
    ...(seed ? { seedHistory: seed.map(historyEntry) } : {}),
    ...(engine.profiles ? { profiles: parseProfiles(m.profiles) } : {}),
  };
}

/** The client's profiles from a request's `_meta`, when the engine applies them. */
function profilesFromMeta(
  meta: Record<string, unknown> | null | undefined,
  engine: Engine,
): AgentProfile[] | undefined {
  return engine.profiles ? parseProfiles(setupMeta(meta).profiles) : undefined;
}

function historyEntry(raw: unknown): HistoryEntry {
  const bad = () =>
    acp2.RequestError.invalidParams({ entry: raw }, "Bad seedHistory entry");
  if (!raw || typeof raw !== "object") throw bad();
  const e = raw as Record<string, unknown>;
  if (typeof e.text !== "string") throw bad();
  if (e.role === "user") return { role: "user", text: e.text };
  if (e.role !== "assistant") throw bad();
  const calls = Array.isArray(e.toolCalls) ? e.toolCalls : [];
  return {
    role: "assistant",
    text: e.text,
    ...(calls.length
      ? {
          toolCalls: calls.map((c) => {
            const t = c as Record<string, unknown>;
            const r = t.result as Record<string, unknown> | undefined;
            if (
              typeof t.id !== "string" ||
              typeof t.name !== "string" ||
              typeof r?.success !== "boolean" ||
              typeof r?.text !== "string"
            )
              throw bad();
            return {
              id: t.id,
              name: t.name,
              ...(t.arguments !== undefined ? { arguments: t.arguments } : {}),
              result: { success: r.success, text: r.text },
            };
          }),
        }
      : {}),
  };
}

/** Engine errors (bad picks, unknown sessions) reach the client as invalid params. */
async function asInvalidParams<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (err instanceof acp2.RequestError) throw err;
    throw acp2.RequestError.invalidParams(
      undefined,
      err instanceof Error ? err.message : String(err),
    );
  }
}

/**
 * Engine errors with their message: `InvalidParamsError` as invalid params,
 * anything else as an internal error.
 */
async function engineCall<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (err instanceof acp2.RequestError) throw err;
    const message = err instanceof Error ? err.message : String(err);
    if (err instanceof InvalidParamsError)
      throw acp2.RequestError.invalidParams(undefined, message);
    throw acp2.RequestError.internalError(undefined, message);
  }
}

/** Per-connection state shared by the v1 and v2 handler sets. */
class Connection {
  readonly sessions = new Map<string, LiveSession>();
  ledger = false;
  canElicit = false;
  /** The latest quota snapshot any session reported (`quota/status`). */
  quota: QuotaPool[] = [];
  private quotaSent = "";
  private peer?: Peer;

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
    setup: Omit<SessionSetup, "permissionLevel" | "profile">,
    level: PermissionLevel,
    resumeId?: string,
    profile: string = DEFAULT_PROFILE,
  ): Promise<LiveSession> {
    this.peer = peer;
    const profiles = this.engine.profiles ? (setup.profiles ?? []) : undefined;
    const live = new LiveSession(
      this.proto,
      peer,
      this.ledger,
      this.canElicit,
      level,
      (pools) => this.reportQuota(pools),
      profiles,
    );
    if (profiles) live.selectProfile(profile);
    const full: SessionSetup = {
      ...setup,
      permissionLevel: level,
      ...(profiles && profile !== DEFAULT_PROFILE
        ? { profile: selectionFor(profile, profiles) }
        : {}),
    };
    let session: EngineSession;
    const engine = this.engine;
    if (resumeId) {
      const resume = engine.resumeSession?.bind(engine);
      if (!resume) throw acp2.RequestError.methodNotFound("session/resume");
      session = await engineCall(() => resume(resumeId, full, live.host));
    } else {
      session = await engineCall(() => engine.createSession(full, live.host));
    }
    live.bind(session);
    this.sessions.set(session.sessionId, live);
    return live;
  }

  /**
   * A quota snapshot from any session: kept for `quota/status` and pushed to
   * v2 clients as `quota/status_update` when it changed.
   */
  async reportQuota(pools: QuotaPool[]): Promise<void> {
    this.quota = pools;
    const json = JSON.stringify(pools);
    if (this.proto !== 2 || json === this.quotaSent || !this.peer) return;
    this.quotaSent = json;
    await this.peer.notify("quota/status_update", { pools });
  }

  async setConfig(sessionId: string, configId: string, value: unknown) {
    const live = this.get(sessionId);
    if (configId === PERMISSION_LEVEL_CONFIG_ID) {
      if (!isPermissionLevel(value))
        throw acp2.RequestError.invalidParams(
          { value },
          "Unknown permission level",
        );
      await live.engineSession.setPermissionLevel(value);
      live.level = value;
      return live;
    }
    if (configId === PROFILE_CONFIG_ID && live.profiles) {
      const profiles = live.profiles;
      if (typeof value !== "string" || !offersProfile(value, profiles))
        throw acp2.RequestError.invalidParams({ value }, "Unknown profile");
      const set = live.engineSession.setProfile?.bind(live.engineSession);
      if (!set)
        throw acp2.RequestError.invalidParams(
          { configId },
          "Unknown config option",
        );
      await engineCall(() => set(live.selectionFor(value)));
      live.selectProfile(value);
      return live;
    }
    const own = live.engineSession.configOptions?.() ?? [];
    if (
      !live.engineSession.setConfigOption ||
      !own.some((o) => o.id === configId)
    )
      throw acp2.RequestError.invalidParams(
        { configId },
        "Unknown config option",
      );
    if (typeof value !== "string")
      throw acp2.RequestError.invalidParams(
        { value },
        "Config values must be ids",
      );
    const set = live.engineSession.setConfigOption.bind(live.engineSession);
    await asInvalidParams(() => set(configId, value));
    return live;
  }

  /** `session/options`: what a new session would start with. */
  async newSessionOptions(
    cwd: string,
    meta?: Record<string, unknown> | null,
  ): Promise<ConfigSelect[]> {
    const profiles = profilesFromMeta(meta, this.engine);
    return [
      permissionLevelOption(DEFAULT_PERMISSION_LEVEL),
      ...(profiles ? [profileOption(profiles, DEFAULT_PROFILE)] : []),
      ...((await this.engine.sessionOptions?.(cwd)) ?? []),
    ];
  }

  async preview(params: unknown) {
    const p = (params ?? {}) as {
      cwd?: unknown;
      configOptions?: { configId?: unknown; value?: unknown }[];
      _meta?: Record<string, unknown> | null;
    };
    if (typeof p.cwd !== "string")
      throw acp2.RequestError.invalidParams({ cwd: p.cwd }, "cwd is required");
    checkCwd(p.cwd);
    const engine = this.engine;
    if (!engine.previewConfig)
      throw acp2.RequestError.methodNotFound(CONFIG_PREVIEW_METHOD);
    const profiles = profilesFromMeta(p._meta, engine);
    const { level, profile, picks } = initialPicks(
      (p.configOptions ?? []).map((o) => ({
        configId: String(o.configId),
        value: o.value,
      })),
      profiles,
    );
    const cwd = p.cwd;
    const r = await asInvalidParams(() =>
      (engine.previewConfig as NonNullable<Engine["previewConfig"]>)(
        cwd,
        picks,
      ),
    );
    const options = [
      permissionLevelOption(level),
      ...(profiles ? [profileOption(profiles, profile)] : []),
      ...r.options,
    ];
    return {
      configOptions:
        this.proto === 2 ? toV2Options(options) : toV1Options(options),
      availability: {
        [PERMISSION_LEVEL_CONFIG_ID]: "available",
        ...(profiles ? { [PROFILE_CONFIG_ID]: "available" } : {}),
        ...r.availability,
      },
      rejected: r.rejected,
    };
  }

  async listSessions(cwd: string | null | undefined) {
    const list = (await this.engine.listSessions?.(cwd ? { cwd } : {})) ?? [];
    return {
      sessions: list.map((s) => ({
        sessionId: s.sessionId,
        cwd: s.cwd,
        ...(s.title ? { title: s.title } : {}),
        ...(s.updatedAt ? { updatedAt: s.updatedAt } : {}),
      })),
    };
  }

  async boundaries(params: unknown) {
    const h = this.engine.history;
    if (!h) throw acp2.RequestError.methodNotFound(HISTORY_BOUNDARIES_METHOD);
    const id = (params as { sessionId?: unknown } | undefined)?.sessionId;
    if (typeof id !== "string")
      throw acp2.RequestError.invalidParams(undefined, "sessionId is required");
    return { boundaries: await asInvalidParams(() => h.boundaries(id)) };
  }

  async fork(params: unknown) {
    const h = this.engine.history;
    if (!h) throw acp2.RequestError.methodNotFound(HISTORY_FORK_METHOD);
    const p = (params ?? {}) as { sessionId?: unknown; cursorId?: unknown };
    if (typeof p.sessionId !== "string")
      throw acp2.RequestError.invalidParams(undefined, "sessionId is required");
    const id = p.sessionId;
    const cursor = typeof p.cursorId === "string" ? p.cursorId : undefined;
    return asInvalidParams(() => h.fork(id, cursor));
  }

  async close(sessionId: string): Promise<void> {
    const live = this.sessions.get(sessionId);
    if (!live) return;
    this.sessions.delete(sessionId);
    await live.engineSession.close();
  }
}

const passThrough = (p: unknown) => p;

function v2App(engine: Engine) {
  const conn = new Connection(engine, 2);
  const features = {
    configPreview: Boolean(engine.previewConfig),
    history: Boolean(engine.history),
    seeds: Boolean(engine.history && engine.history.seeds !== false),
    profiles: Boolean(engine.profiles),
  };
  const commands = (live: LiveSession) => {
    const list = live.engineSession.availableCommands?.();
    return list ? { availableCommands: toV2Commands(list) } : {};
  };
  return acp2
    .agent()
    .onRequest("initialize", ({ params }) => {
      conn.ledger = clientSupports(params.capabilities?._meta, "ledger");
      conn.canElicit = Boolean(params.capabilities?.elicitation?.form);
      return {
        protocolVersion: acp2.PROTOCOL_VERSION,
        info: engine.info,
        capabilities: {
          session: {
            systemPrompt: {},
            prompt: {
              embeddedContext: {},
              ...(engine.images ? { image: {} } : {}),
            },
            ...(engine.sessionOptions ? { options: {} } : {}),
            ...(engine.history ? { fork: {} } : {}),
          },
          ...(engine.quota ? { quota: {} } : {}),
          _meta: extensionAdvertisement(features),
        },
      };
    })
    .onRequest("session/new", async ({ params, client }) => {
      checkCwd(params.cwd);
      const setup = setupFromMeta(params._meta, engine, true);
      const { level, profile, picks } = initialPicks(
        params.configOptions,
        setup.profiles,
      );
      const live = await conn.open(
        client,
        {
          cwd: params.cwd,
          systemPrompt: systemPromptText(params.systemPrompt),
          mcpServers: mcpSpecs(params.mcpServers),
          configPicks: picks,
          ...setup,
        },
        level,
        undefined,
        profile,
      );
      return {
        sessionId: live.engineSession.sessionId,
        configOptions: toV2Options(live.configOptions()),
        ...commands(live),
      };
    })
    .onRequest("session/fork", async ({ params, client }) => {
      // Standard ACP fork (unstable): the engine copies the history (up to
      // `cursorId`, one of our `history/boundaries` ids, else all of it) to
      // a new session, which is then attached like a resumed one. Nothing
      // is re-run and the source doesn't change.
      checkCwd(params.cwd);
      const h = engine.history;
      if (!h) throw acp2.RequestError.methodNotFound("session/fork");
      const setup = setupFromMeta(params._meta, engine, false);
      const { level, profile, picks } = initialPicks(
        params.configOptions,
        setup.profiles,
      );
      const forked = await asInvalidParams(() =>
        h.fork(params.sessionId, params.cursorId ?? undefined),
      );
      const live = await conn.open(
        client,
        {
          cwd: params.cwd,
          systemPrompt: systemPromptText(params.systemPrompt),
          mcpServers: mcpSpecs(params.mcpServers),
          configPicks: picks,
          ...setup,
        },
        level,
        forked.sessionId,
        profile,
      );
      return {
        sessionId: live.engineSession.sessionId,
        configOptions: toV2Options(live.configOptions()),
        ...commands(live),
      };
    })
    .onRequest("quota/status", async () => {
      if (!engine.quota) throw acp2.RequestError.methodNotFound("quota/status");
      return { pools: conn.quota };
    })
    .onRequest("session/resume", async ({ params, client }) => {
      checkCwd(params.cwd);
      await conn.close(params.sessionId);
      const setup = setupFromMeta(params._meta, engine, false);
      const { level, profile, picks } = initialPicks(
        params.configOptions,
        setup.profiles,
      );
      const live = await conn.open(
        client,
        {
          cwd: params.cwd,
          systemPrompt: systemPromptText(params.systemPrompt),
          mcpServers: mcpSpecs(params.mcpServers),
          configPicks: picks,
          ...setup,
        },
        level,
        params.sessionId,
        profile,
      );
      // The client owns the history (adapters are stateless), so there is
      // nothing to replay: say so straight away.
      if (params.replayFrom)
        await client.notify("session/update", {
          sessionId: params.sessionId,
          update: { sessionUpdate: "replay_complete" },
        });
      // The spec asks for the current state before the response, replay or
      // not; a freshly resumed session runs nothing.
      await client.notify("session/update", {
        sessionId: params.sessionId,
        update: { sessionUpdate: "state_update", state: "idle" },
      });
      return {
        configOptions: toV2Options(live.configOptions()),
        ...commands(live),
      };
    })
    .onRequest("session/list", async ({ params }) =>
      conn.listSessions(params.cwd),
    )
    .onRequest("session/options", async ({ params }) => {
      checkCwd(params.cwd);
      const live = params.sessionId
        ? conn.sessions.get(params.sessionId)
        : undefined;
      const options = live
        ? live.configOptions()
        : await conn.newSessionOptions(params.cwd, params._meta);
      return { configOptions: toV2Options(options) };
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
      const live = await conn.setConfig(
        params.sessionId,
        params.configId,
        params.value,
      );
      return { configOptions: toV2Options(live.configOptions()) };
    })
    .onRequest("session/close", async ({ params }) => {
      await conn.close(params.sessionId);
      return {};
    })
    .onRequest(CONFIG_PREVIEW_METHOD, passThrough, ({ params }) =>
      conn.preview(params),
    )
    .onRequest(HISTORY_BOUNDARIES_METHOD, passThrough, ({ params }) =>
      conn.boundaries(params),
    )
    .onRequest(HISTORY_FORK_METHOD, passThrough, ({ params }) =>
      conn.fork(params),
    );
}

function v1App(engine: Engine) {
  const conn = new Connection(engine, 1);
  return acp1
    .agent()
    .onRequest("initialize", ({ params }) => {
      conn.ledger = clientSupports(params.clientCapabilities?._meta, "ledger");
      conn.canElicit = Boolean(params.clientCapabilities?.elicitation?.form);
      return {
        protocolVersion: acp1.PROTOCOL_VERSION,
        agentInfo: engine.info,
        agentCapabilities: {
          promptCapabilities: {
            embeddedContext: true,
            ...(engine.images ? { image: true } : {}),
          },
          sessionCapabilities: {
            systemPrompt: {},
            close: {},
            list: {},
            ...(engine.resumeSession ? { resume: {} } : {}),
          },
          _meta: extensionAdvertisement({
            configPreview: Boolean(engine.previewConfig),
          }),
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
          ...setupFromMeta(params._meta, engine, false),
        },
        DEFAULT_PERMISSION_LEVEL,
      );
      return {
        sessionId: live.engineSession.sessionId,
        configOptions: toV1Options(live.configOptions()),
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
          ...setupFromMeta(params._meta, engine, false),
        },
        DEFAULT_PERMISSION_LEVEL,
        params.sessionId,
      );
      return { configOptions: toV1Options(live.configOptions()) };
    })
    .onRequest("session/list", async ({ params }) =>
      conn.listSessions(params.cwd),
    )
    .onRequest("session/prompt", async ({ params }) => {
      const { done } = await conn.get(params.sessionId).prompt(params.prompt);
      const end = await done;
      if (end.stopReason === "error")
        // v1 has no error stop reason: fail the request instead.
        throw acp1.RequestError.internalError(end.data, end.message);
      return { stopReason: end.stopReason };
    })
    .onNotification("session/cancel", async ({ params }) => {
      await conn.sessions.get(params.sessionId)?.engineSession.cancel();
    })
    .onRequest("session/set_config_option", async ({ params }) => {
      const live = await conn.setConfig(
        params.sessionId,
        params.configId,
        "value" in params ? params.value : undefined,
      );
      return { configOptions: toV1Options(live.configOptions()) };
    })
    .onRequest("session/close", async ({ params }) => {
      await conn.close(params.sessionId);
      return {};
    })
    .onRequest(CONFIG_PREVIEW_METHOD, passThrough, ({ params }) =>
      conn.preview(params),
    );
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
