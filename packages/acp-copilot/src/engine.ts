import { randomUUID } from "node:crypto";
import {
  type ConfigSelect,
  type ElicitationAsk,
  type Engine,
  type EngineSession,
  InvalidParamsError,
  type LeashEvent,
  type McpServerSpec,
  type PermissionLevel,
  type PromptPart,
  type QuotaPool,
  type SessionHost,
  type SessionSetup,
  type SessionSummary,
  type SlashCommand,
  type SubagentEvent,
  type ToolOutput,
  type TurnEnd,
} from "@ai-leash/acp-core";
import type {
  CreateSessionOptions,
  ElicitationContext,
  ElicitationResult,
  ExitPlanModeRequest,
  ExitPlanModeResult,
  MCPServerConfig,
  MessageOptions,
  Model,
  PermissionHandler,
  ResumeSessionOptions,
  SessionEvent,
  SessionListFilter,
  SessionMetadata,
} from "@microsoft/copilot-sdk";
import {
  type CommandInfo,
  type CommandResult,
  commandOf,
  offeredCommands,
  replyText,
  resultNotice,
  subcommandList,
  toSlashCommands,
} from "./commands.js";
import {
  copilotHistory,
  type HistoryClient,
  type ImportEvent,
  toImportEvents,
} from "./history.js";
import {
  assumedDefault,
  type CatalogModel,
  catalogFrom,
  checkPicks,
  EFFORT_CONFIG_ID,
  effortOption,
  effortProblem,
  MODEL_CONFIG_ID,
  modelOption,
  type PolicyEntry,
  preview,
  withPolicy,
} from "./models.js";
import {
  AGENT_MODE_CONFIG_ID,
  type AgentMode,
  agentModeOption,
  isAgentMode,
} from "./modes.js";
import {
  COPILOT_MODE,
  type FileTexts,
  judgeApproves,
  toAsk,
} from "./permissions.js";
import {
  type QuotaSnapshot,
  type QuotaSnapshots,
  quotaPools,
} from "./quota.js";
import { protocolMismatchMessage } from "./runtime.js";
import { type CopilotSettings, DEFAULT_SETTINGS } from "./settings.js";
import {
  describeTool,
  onlyTodoSql,
  PLAN_TOOLS,
  PROPOSAL_PLAN_ID,
  type SqlTodo,
  sqlTodoEntries,
  TODO_PLAN_ID,
  TURN_END_TOOLS,
  todoEntries,
} from "./tools.js";

/** The parts of `CopilotSession` the engine uses (a fake stands in for tests). */
export interface CopilotSessionLike {
  readonly sessionId: string;
  send(options: MessageOptions): Promise<string>;
  abort(): Promise<void>;
  disconnect(): Promise<void>;
  /** Flat options: the README's nested `inference` shape is ignored (probed). */
  setModel(
    model: string,
    options?: { reasoningEffort?: string },
  ): Promise<void>;
  readonly permissionModeResult?:
    | { success: boolean; mode: string; reason?: string }
    | undefined;
  readonly rpc: {
    permissions: {
      setMode(params: {
        mode: (typeof COPILOT_MODE)[PermissionLevel];
      }): Promise<{ success: boolean; mode: string; reason?: string }>;
    };
    model: {
      getCurrent(): Promise<{ modelId?: string; reasoningEffort?: string }>;
      getSelectionPolicy(): Promise<{ ready: boolean; models: PolicyEntry[] }>;
    };
    history: {
      importConversation(params: { events: ImportEvent[] }): Promise<void>;
    };
    plan: {
      readSqlTodos(): Promise<{ rows: SqlTodo[] }>;
    };
    mode: {
      get(): Promise<AgentMode>;
      set(params: {
        mode: AgentMode;
      }): Promise<{ modelChanged: boolean; modeApplied?: boolean }>;
    };
    /** Slash commands (`commands.ts`). */
    commands: {
      list(): Promise<{ commands: CommandInfo[] }>;
      invoke(params: { name: string; input?: string }): Promise<CommandResult>;
    };
    /** The session's accumulated usage (experimental; read per turn). */
    usage?: { getMetrics(): Promise<UsageMetrics> };
    /** The account's quota, as the session last saw it (experimental). */
    quota?: {
      get(): Promise<{ snapshots: Record<string, QuotaSnapshot | undefined> }>;
    };
  };
}

/** The parts of `usage.getMetrics()` a turn's charge is read from. */
export interface UsageMetrics {
  /** User-initiated premium requests so far (fractional with multipliers). */
  totalPremiumRequestCost: number;
  /** Nano AI units so far; 1e9 make one AI credit. */
  totalNanoAiu?: number;
  aiCreditsStatus?: "complete" | "partial" | "unavailable";
}

/** The parts of `CopilotClient` the engine uses. */
export interface CopilotClientLike extends HistoryClient {
  /** The account's quota (experimental; a network call). */
  rpc: HistoryClient["rpc"] & {
    account?: {
      getQuota(params: Record<string, never>): Promise<{
        quotaSnapshots: QuotaSnapshots;
      }>;
    };
  };
  start(): Promise<void>;
  stop(): Promise<unknown>;
  createSession(options: CreateSessionOptions): Promise<CopilotSessionLike>;
  resumeSession(
    sessionId: string,
    options: ResumeSessionOptions,
  ): Promise<CopilotSessionLike>;
  listModels(): Promise<Model[]>;
  listSessions(filter?: SessionListFilter): Promise<SessionMetadata[]>;
}

export interface CopilotEngineOptions {
  /** Makes the SDK client; called once, on first use. */
  client: () => CopilotClientLike;
  version: string;
  /** The launch settings (`settings.ts`); the defaults when omitted. */
  settings?: CopilotSettings;
  /** Where problems the client never sees are reported (stderr in the bin). */
  log?: (line: string) => void;
  /**
   * The Copilot CLI's own version (`copilot --version`), for the notice
   * when its protocol doesn't match the SDK's.
   */
  cliVersion?: () => Promise<string | undefined>;
}

/**
 * `session.info` categories (`infoType`) that never become a notice:
 *
 * - `search_subagent_exploration_guidance`: a runtime feature-flag status
 *   ("Search-subagent exploration guidance: disabled.") sent near the
 *   start of almost every session (91 of 105 recorded `session.info`
 *   events in `playground/sdk-probes/runs`). Nothing to act on.
 * - `cancellation`: "Operation cancelled by user", sent on every abort and
 *   when a rejected permission ends the turn (live run, 2026-12-18). The
 *   idle `stopReason: cancelled` already says the turn was cancelled, and a
 *   rejected call's own result says it was rejected.
 */
export const HIDDEN_INFO_TYPES: ReadonlySet<string> = new Set([
  "search_subagent_exploration_guidance",
  "cancellation",
]);

/**
 * `session.info` categories always shown: the ones `InfoData.infoType`
 * documents in `@microsoft/copilot-sdk` 2.0.15
 * (`generated/session-events.d.ts`: "notification", "timing",
 * "context_window", "mcp", "snapshot", "configuration", "authentication",
 * "model") minus `timing` and `snapshot` (bookkeeping, not something to act
 * on), plus the two named elsewhere in the SDK or seen in recorded runs:
 * `service_tier_fallback` (`ServiceTierOptions.fallbackTier`) and
 * `transport_reconnect` (runs).
 *
 * Any other category is shown only when the SDK doesn't mark the event
 * `ephemeral`. The live run of 2026-12-18 showed an ephemeral info whose
 * whole message was a just-created file's path, right after the `create`
 * call's approval; its category wasn't recorded, and the SDK's list is open
 * ("e.g."), so it is filtered by this rule (ephemeral and not a known
 * user-facing category), never by its text. Every shown notice carries its
 * `infoType` in `_meta["sh.pgd.ai-leash"]`, so a client can filter more.
 */
export const SHOWN_INFO_TYPES: ReadonlySet<string> = new Set([
  "notification",
  "context_window",
  "mcp",
  "configuration",
  "authentication",
  "model",
  "service_tier_fallback",
  "transport_reconnect",
]);

/** Whether a `session.info` becomes a notice (see the two sets above). */
export function showsInfo(infoType: string, ephemeral: boolean): boolean {
  if (HIDDEN_INFO_TYPES.has(infoType)) return false;
  return SHOWN_INFO_TYPES.has(infoType) || !ephemeral;
}

/**
 * Copilot's built-in tools that the client's own replace (SDK 2.0.15
 * `getBuiltinDescriptors`): turned off when the client provides them.
 * Sub-agents: `task` and the tools that manage what it starts (`ToolSet`
 * "Isolated" group), and the dynamic workflows, which can start agents
 * too. Messaging: its inbox between agents.
 */
const COPILOT_SUB_AGENT_TOOLS = [
  "builtin:task",
  "builtin:read_agent",
  "builtin:write_agent",
  "builtin:list_agents",
  "builtin:dynamic_workflows_manage",
  "builtin:run_dynamic_workflow",
];
const COPILOT_MESSAGING_TOOLS = ["builtin:send_inbox", "builtin:read_inbox"];

/** The built-in tools `setup` turns off. */
function excludedFor(setup: SessionSetup): string[] {
  return [
    ...(setup.clientSubAgents ? COPILOT_SUB_AGENT_TOOLS : []),
    ...(setup.clientMessaging ? COPILOT_MESSAGING_TOOLS : []),
  ];
}

/**
 * Copilot echoes `excludedTools` back at the first turn as a `configuration`
 * info, e.g. "Disabled tools: list_agents, read_agent, task, write_agent"
 * (probed, copilot 2.0.15): our own setting, nothing for the user. It lists
 * only the tools the session had (`send_inbox` and `read_inbox` were
 * missing when not offered), so true when every tool `message` lists is
 * one in `excluded`.
 */
export function echoesExcludedTools(
  message: string,
  excluded: readonly string[],
): boolean {
  const m = /^Disabled tools: (.*)$/.exec(message);
  if (!m) return false;
  if (excluded.length === 0) return false;
  const listed = new Set(m[1].split(",").map((t) => t.trim()));
  const ours = new Set(excluded.map((t) => t.replace(/^builtin:/, "")));
  return [...listed].every((t) => ours.has(t));
}

/**
 * GitHub Copilot as an acp-core engine, on `@microsoft/copilot-sdk`.
 * All Copilot knowledge (event names, permission kinds, tool names, modes)
 * stays in this package; acp-core only sees `LeashEvent`s.
 */
export class CopilotEngine implements Engine {
  readonly info;
  readonly history;
  /** Images go to the SDK as `blob` attachments (`MessageOptions.attachments`). */
  readonly images = true;
  /** The account's quota snapshots become quota pools (`quota.ts`). */
  readonly quota = true;
  readonly settings: CopilotSettings;
  private client?: Promise<CopilotClientLike>;

  constructor(private readonly options: CopilotEngineOptions) {
    this.info = {
      name: "leash-acp-copilot",
      title: "GitHub Copilot (AI Leash)",
      version: options.version,
    };
    this.settings = options.settings ?? DEFAULT_SETTINGS;
    this.history = copilotHistory(() => this.started());
  }

  private started(): Promise<CopilotClientLike> {
    this.client ??= (async () => {
      const c = this.options.client();
      try {
        await c.start();
      } catch (err) {
        // Not cached: the next session tries again (after an update).
        this.client = undefined;
        const mismatch = protocolMismatchMessage(
          err,
          await this.options.cliVersion?.().catch(() => undefined),
        );
        throw mismatch ? new Error(mismatch, { cause: err }) : err;
      }
      return c;
    })();
    return this.client;
  }

  private readonly log = (line: string) => this.options.log?.(line);

  /**
   * The model catalog, no session needed. The SDK caches it after the first
   * call (1.6 s, then 0 ms in the probes), so it's asked every time rather
   * than cached here as well; a model enabled later shows once the SDK
   * refreshes its cache.
   */
  async catalog(): Promise<CatalogModel[]> {
    return catalogFrom(await (await this.started()).listModels());
  }

  private async prepare(setup: SessionSetup, host: SessionHost) {
    const client = await this.started();
    const catalog = await this.catalog();
    const { [AGENT_MODE_CONFIG_ID]: mode, ...rest } = setup.configPicks ?? {};
    const { picks, rejected } = checkPicks(catalog, rest);
    if (mode !== undefined && !isAgentMode(mode, this.settings.autopilot))
      rejected.push({
        id: AGENT_MODE_CONFIG_ID,
        value: mode,
        reason: `No agent mode ${mode}`,
      });
    if (rejected.length)
      throw new InvalidParamsError(rejected.map((r) => r.reason).join("; "));
    const session = new CopilotEngineSession(
      setup,
      host,
      this.settings,
      catalog,
      this.log,
    );
    return { client, picks, mode: mode as AgentMode | undefined, session };
  }

  async createSession(setup: SessionSetup, host: SessionHost) {
    const { client, picks, mode, session } = await this.prepare(setup, host);
    await session.attach(
      await client.createSession(session.sessionOptions(picks)),
    );
    if (mode) await session.setConfigOption(AGENT_MODE_CONFIG_ID, mode);
    if (setup.seedHistory?.length) await session.seed(setup.seedHistory);
    return session;
  }

  async resumeSession(
    sessionId: string,
    setup: SessionSetup,
    host: SessionHost,
  ) {
    const { client, picks, mode, session } = await this.prepare(setup, host);
    // The SDK doesn't persist the system message (or any of these
    // options): send them all again on every resume.
    await session.attach(
      await client.resumeSession(sessionId, session.sessionOptions({})),
    );
    if (picks.model || picks.effort) await session.applyPicks(picks);
    if (mode) await session.setConfigOption(AGENT_MODE_CONFIG_ID, mode);
    return session;
  }

  async listSessions(filter: { cwd?: string }): Promise<SessionSummary[]> {
    const client = await this.started();
    const list = await client.listSessions(
      filter.cwd ? { workingDirectory: filter.cwd } : undefined,
    );
    return list
      .filter((m) => !m.isRemote)
      .flatMap((m) => {
        const cwd = m.context?.workingDirectory;
        if (!cwd) return [];
        return [
          {
            sessionId: m.sessionId,
            cwd,
            ...(m.summary ? { title: m.summary } : {}),
            updatedAt: new Date(m.modifiedTime).toISOString(),
          },
        ];
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async sessionOptions(_cwd: string): Promise<ConfigSelect[]> {
    return (await this.previewConfig(_cwd, {})).options;
  }

  async previewConfig(_cwd: string, picks: Record<string, string>) {
    const { [AGENT_MODE_CONFIG_ID]: mode, ...rest } = picks;
    const p = preview(await this.catalog(), rest);
    const autopilot = this.settings.autopilot;
    const ok = mode === undefined || isAgentMode(mode, autopilot);
    // A new session starts interactive (`rpc.mode.get()`, probed).
    const current: AgentMode =
      ok && mode !== undefined ? (mode as AgentMode) : "interactive";
    return {
      options: [...p.options, agentModeOption(current, autopilot)],
      availability: {
        ...p.availability,
        [AGENT_MODE_CONFIG_ID]: "available" as const,
      },
      rejected: ok
        ? p.rejected
        : [
            ...p.rejected,
            {
              id: AGENT_MODE_CONFIG_ID,
              value: mode,
              reason: `No agent mode ${mode}`,
            },
          ],
    };
  }

  /**
   * `quota/status`: the account's quota, read afresh (`account.getQuota`).
   * A failed read keeps the last snapshot the sessions reported.
   */
  async quotaStatus(): Promise<QuotaPool[] | undefined> {
    const client = await this.client?.catch(() => undefined);
    const read = await client?.rpc.account
      ?.getQuota({})
      .catch((err: unknown) => {
        this.log(
          `acp-copilot: couldn't read the account's quota: ${String(err)}`,
        );
        return undefined;
      });
    return read ? quotaPools(read.quotaSnapshots) : undefined;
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
  /** JSON-RPC error data for the turn's error (a usage limit's). */
  errorData?: Record<string, unknown>;
  /** A quota error's reset being read (`quota.get()`), before the turn ends. */
  limitRead?: Promise<void>;
  /** Message/reasoning ids that streamed deltas, and what they streamed. */
  streamed: Map<string, string>;
  /** The root agent's reply text so far, each message trimmed. */
  replies: string[];
  /** A `task_complete` summary sent as the reply (`TURN_END_TOOLS`). */
  summary?: string;
  finish(end: TurnEnd): void;
  /** `finish` is on its way: later events aren't this turn's. */
  ended?: boolean;
  /**
   * Started while a cancelled turn's tail was still running (`stale`):
   * its events are dropped until this turn's own user message, or the
   * tail's `session.idle`.
   */
  waitStart?: boolean;
}

export class CopilotEngineSession implements EngineSession {
  private session!: CopilotSessionLike;
  /** The to-do table read in flight (`todosChanged`), and the last list sent. */
  private todoRead: Promise<void> = Promise.resolve();
  private sqlTodos = "[]";
  /**
   * A cancelled turn ended before the SDK's `session.idle` (see
   * `assistant.idle`): the SDK may still be running its tail.
   */
  private stale = false;
  private level: PermissionLevel;
  private turn?: Turn;
  /** Calls not shown as tool calls (turn-end markers). */
  private readonly hidden = new Set<string>();
  /** Calls the turn has open, and whose they are (a sub-agent's key, or ""). */
  private readonly open = new Map<string, string>();
  /** Calls the user rejected, for their result if the SDK ends the turn first. */
  private readonly rejected = new Set<string>();
  /** Before/after text from write requests, for the call's final diff. */
  private readonly writes = new Map<string, FileTexts>();
  /** What each shell call printed so far. */
  private readonly shellText = new Map<string, string>();
  /** The `exit_plan_mode` call waiting on the user, for its approval's tool call id. */
  private planCall?: string;
  /** The `ask_user` call waiting on the user, for its form's tool call id. */
  private askCall?: string;
  /** Sub-agent keys by `agentId`, and keys of those started without one. */
  private readonly agents = new Map<string, string>();
  private readonly unbound: string[] = [];
  private model = "";
  /** The session metrics at the last turn's end (`charge`). */
  private metrics?: ChargeTotals;
  private effort?: string;
  private agentMode: AgentMode = "interactive";
  /** The slash commands offered (`commands.ts`). */
  private commands: CommandInfo[] = [];

  constructor(
    private readonly setup: SessionSetup,
    private readonly host: SessionHost,
    private readonly settings: CopilotSettings,
    private catalog: CatalogModel[],
    private readonly log: (line: string) => void,
  ) {
    this.level = setup.permissionLevel;
  }

  get sessionId(): string {
    return this.session.sessionId;
  }

  /**
   * Options for both `createSession` and `resumeSession`. Every launch
   * setting goes in explicitly (see `settings.ts` for each value's source).
   */
  sessionOptions(picks: {
    model?: string;
    effort?: string;
  }): CreateSessionOptions & ResumeSessionOptions {
    const servers = mcpServers(this.setup.mcpServers);
    const excluded = excludedFor(this.setup);
    const s = this.settings;
    return {
      workingDirectory: this.setup.cwd,
      ...(picks.model ? { model: picks.model } : {}),
      ...(picks.effort ? { inference: { reasoningEffort: picks.effort } } : {}),
      ...(this.setup.systemPrompt
        ? {
            systemMessage: { mode: "append", content: this.setup.systemPrompt },
          }
        : {}),
      // One authority for the project's instructions (acp-adapters-verified
      // design §2): when the client's system prompt carries them, Copilot
      // doesn't load its own copy. (`skipCustomInstructions` also skips
      // `.github/copilot-instructions.md` and CLAUDE.md.)
      ...(this.setup.projectInstructionsInPrompt
        ? { instructions: { skipCustomInstructions: true } }
        : {}),
      permissions: {
        mode: COPILOT_MODE[this.level],
        onRequest: this.onPermission,
      },
      interaction: {
        onExitPlanModeRequest: this.onExitPlanMode,
        ...(s.askUser === "elicitation"
          ? {
              askUserVariant: "elicitation" as const,
              onElicitationRequest: this.onElicitation,
            }
          : {}),
      },
      execution: {
        autopilot: s.autopilot
          ? { continuationEnabled: true }
          : { continuationEnabled: false, maxContinues: 0 },
      },
      events: { streaming: true, onEvent: (e) => this.onEvent(e) },
      state: {
        // AI Leash's memory only (Q12): Copilot's own memory stays off.
        memory: { enabled: s.memory },
        infiniteSessions: s.infiniteSessions
          ? {
              enabled: true,
              backgroundCompactionThreshold: s.compactionThreshold,
              bufferExhaustionThreshold: s.bufferExhaustionThreshold,
            }
          : { enabled: false },
      },
      ...(servers ? { mcp: { servers } } : {}),
      // The client's tools replace Copilot's own, so the model can't pick
      // them instead.
      ...(excluded.length ? { tools: { excludedTools: excluded } } : {}),
    };
  }

  async attach(session: CopilotSessionLike): Promise<void> {
    this.session = session;
    const r = session.permissionModeResult;
    if (r && !r.success)
      throw new Error(
        `Copilot refused permission mode ${COPILOT_MODE[this.level]}${r.reason ? `: ${r.reason}` : ""}`,
      );
    const current = await session.rpc.model.getCurrent();
    this.model = current.modelId ?? assumedDefault(this.catalog) ?? "";
    this.effort = current.reasoningEffort;
    // A resumed session may still be in plan mode.
    const mode = await session.rpc.mode.get();
    if (isAgentMode(mode, true)) this.agentMode = mode;
    await this.loadCommands();
    // A resumed session's metrics already hold its earlier turns: the
    // first turn's charge is what it adds to them.
    this.metrics = await this.readMetrics();
    void this.readQuota();
  }

  /**
   * The account's quota as the session knows it (`quota.get()`, no network
   * call), sent as a snapshot; read at setup, after each turn and when the
   * runtime observes a new quota state.
   */
  private async readQuota(): Promise<void> {
    const q = await this.session.rpc.quota?.get().catch((err: unknown) => {
      this.log(`acp-copilot: quota unavailable: ${String(err)}`);
      return undefined;
    });
    if (q) this.emit({ type: "quota", pools: quotaPools(q.snapshots) });
  }

  /** The session's premium requests and AI credits so far, if readable. */
  private async readMetrics(): Promise<ChargeTotals | undefined> {
    const m = await this.session.rpc.usage?.getMetrics().catch((err) => {
      this.log(`acp-copilot: usage metrics unavailable: ${String(err)}`);
      return undefined;
    });
    if (!m) return undefined;
    return {
      premiumRequests: m.totalPremiumRequestCost,
      ...(m.totalNanoAiu !== undefined && m.aiCreditsStatus !== "unavailable"
        ? { nanoAiu: m.totalNanoAiu }
        : {}),
    };
  }

  /**
   * What the turn was charged: the session metrics' growth since the last
   * turn (Copilot reports premium requests per session, not per call: a
   * call's `cost` is only its model's multiplier).
   */
  private async charge(): Promise<void> {
    const now = await this.readMetrics();
    const before = this.metrics;
    if (now) this.metrics = now;
    if (!now || !before) return;
    const premium = growth(now.premiumRequests, before.premiumRequests);
    const credits =
      now.nanoAiu !== undefined && before.nanoAiu !== undefined
        ? growth(now.nanoAiu, before.nanoAiu) / 1e9
        : undefined;
    this.emit({
      type: "charge",
      premiumRequests: premium,
      ...(credits !== undefined ? { aiCredits: credits } : {}),
      source: "copilot:usage.getMetrics",
    });
  }

  /**
   * When a quota limit lifts: the latest reset among the exhausted quotas
   * the session knows (`quota.get()`), in Unix seconds.
   */
  private async quotaResetsAt(): Promise<number | undefined> {
    const q = await this.session.rpc.quota?.get().catch(() => undefined);
    const resets = Object.values(q?.snapshots ?? {})
      .filter(
        (s): s is QuotaSnapshot =>
          !!s &&
          !s.isUnlimitedEntitlement &&
          (s.hasQuota === false || s.remainingPercentage <= 0),
      )
      .flatMap((s) =>
        s.resetDateEpochMs !== undefined ? [s.resetDateEpochMs] : [],
      );
    return resets.length ? Math.ceil(Math.max(...resets) / 1000) : undefined;
  }

  /** Reads Copilot's commands; true when the offered list changed. */
  private async loadCommands(): Promise<boolean> {
    try {
      const { commands } = await this.session.rpc.commands.list();
      const next = offeredCommands(commands);
      if (JSON.stringify(next) === JSON.stringify(this.commands)) return false;
      this.commands = next;
      return true;
    } catch (err) {
      this.log(`acp-copilot: slash commands unavailable: ${String(err)}`);
      return false;
    }
  }

  availableCommands(): SlashCommand[] {
    return toSlashCommands(this.commands);
  }

  /** Experimental: imports history into the new session, running nothing. */
  async seed(entries: NonNullable<SessionSetup["seedHistory"]>): Promise<void> {
    await this.session.rpc.history.importConversation({
      events: toImportEvents(entries),
    });
  }

  async applyPicks(picks: { model?: string; effort?: string }): Promise<void> {
    if (picks.model) await this.setConfigOption(MODEL_CONFIG_ID, picks.model);
    if (picks.effort)
      await this.setConfigOption(EFFORT_CONFIG_ID, picks.effort);
  }

  configOptions(): ConfigSelect[] {
    // Autopilot shows while the session is in it, even with the setting off
    // (Copilot can leave plan mode into it); it is never offered otherwise.
    const mode = agentModeOption(
      this.agentMode,
      this.settings.autopilot || this.agentMode === "autopilot",
    );
    if (!this.model) return [mode];
    const model = this.catalog.find((m) => m.id === this.model);
    const effort = effortOption(model, this.effort);
    return [
      modelOption(this.catalog, this.model),
      ...(effort ? [effort] : []),
      mode,
    ];
  }

  async setConfigOption(id: string, value: string): Promise<void> {
    if (id === MODEL_CONFIG_ID) {
      const next = this.catalog.find((m) => m.id === value);
      if (!next) throw new InvalidParamsError(`No model ${value}`);
      // Keep the effort when the new model has it; otherwise the SDK resets
      // it to the model's default (probed), which the options then show.
      const keep =
        this.effort && next.efforts.includes(this.effort)
          ? this.effort
          : undefined;
      await this.session.setModel(
        value,
        keep ? { reasoningEffort: keep } : undefined,
      );
      this.model = value;
      this.effort = keep ?? next.defaultEffort;
      return;
    }
    if (id === EFFORT_CONFIG_ID) {
      const model = this.catalog.find((m) => m.id === this.model);
      const problem = effortProblem(model, value);
      if (problem) throw new InvalidParamsError(problem);
      await this.session.setModel(this.model, { reasoningEffort: value });
      this.effort = value;
      return;
    }
    if (id === AGENT_MODE_CONFIG_ID) {
      if (!isAgentMode(value, this.settings.autopilot))
        throw new InvalidParamsError(`No agent mode ${value}`);
      const r = await this.session.rpc.mode.set({ mode: value });
      if (r.modeApplied === false)
        throw new Error(`Copilot didn't switch to ${value} mode`);
      this.agentMode = value;
      // Plan mode can bring its own model: show what's current now.
      if (r.modelChanged) {
        const current = await this.session.rpc.model.getCurrent();
        if (current.modelId) this.model = current.modelId;
        this.effort = current.reasoningEffort;
        this.host.configChanged();
      }
      return;
    }
    throw new InvalidParamsError(`No option ${id}`);
  }

  async prompt(parts: PromptPart[]): Promise<TurnEnd> {
    const command = commandOf(parts, this.commands);
    if (command) return this.runCommand(command.command, command.input);
    return this.send(toMessage(parts));
  }

  /**
   * Runs a slash command (`rpc.commands.invoke`) and carries out its
   * result: output as the reply, an agent prompt as a turn of its own, a
   * mode or model it picked as the options, and what needs Copilot's own
   * interface as a notice saying so.
   */
  private async runCommand(
    command: CommandInfo,
    input: string,
  ): Promise<TurnEnd> {
    const name = command.name;
    let r: CommandResult;
    try {
      r = await this.session.rpc.commands.invoke({
        name,
        ...(input ? { input } : {}),
      });
    } catch (err) {
      return {
        stopReason: "error",
        message: `Copilot couldn't run /${name}: ${(err as Error).message ?? String(err)}`,
      };
    }
    if (r.kind === "agent-prompt") {
      const notice: LeashEvent[] = r.notice
        ? [{ type: "notice", severity: "info", title: r.notice }]
        : [];
      if (r.mode) notice.push(...(await this.applyMode(r.mode)));
      if (r.runtimeSettingsChanged) await this.refreshOptions();
      return this.send(
        { prompt: r.prompt, displayPrompt: r.displayPrompt },
        notice,
      );
    }
    // Nothing reaches Copilot's conversation: the turn is the command's.
    this.emit({ type: "user_message", messageId: randomUUID() });
    const reply = (text: string) =>
      this.emit({ type: "text", messageId: randomUUID(), text });
    switch (r.kind) {
      case "text":
        reply(replyText(r));
        break;
      case "completed":
        if (r.mode) for (const e of await this.applyMode(r.mode)) this.emit(e);
        if (r.message) reply(r.message);
        else
          this.emit({
            type: "notice",
            severity: "info",
            title: `/${name} done`,
            meta: { category: "command", command: name, result: r.kind },
          });
        break;
      case "select-subcommand":
        reply(subcommandList(r));
        break;
      case "show-dialog":
      case "add-timeline-entry":
        this.emit(resultNotice(name, r));
        break;
      case "set-model": {
        const known = this.catalog.find((m) => m.id === r.model);
        if (known) {
          await this.setConfigOption(MODEL_CONFIG_ID, r.model);
          if (r.reasoningEffort && known.efforts.includes(r.reasoningEffort))
            await this.setConfigOption(EFFORT_CONFIG_ID, r.reasoningEffort);
          this.host.configChanged();
        }
        this.emit({
          type: "notice",
          severity: r.warning || !known ? "warning" : "info",
          title: known
            ? `Model set to ${known.name}`
            : `/${name} picked ${r.model}, which isn't in the model list`,
          ...(r.warning ? { description: r.warning } : {}),
          meta: { category: "command", command: name, result: r.kind },
        });
        break;
      }
      case "set-plan-model":
        reply(r.message);
        break;
      default:
        this.emit({
          type: "notice",
          severity: "warning",
          title: `/${name} returned a result AI Leash doesn't know (${(r as { kind: string }).kind})`,
          meta: { category: "command", command: name },
        });
    }
    if (r.runtimeSettingsChanged) await this.refreshOptions();
    return { stopReason: "end_turn" };
  }

  /**
   * A command's target mode, through the agent-mode option; one the
   * settings don't allow (autopilot while it's off) is left out, saying so.
   */
  private async applyMode(mode: string): Promise<LeashEvent[]> {
    if (mode === this.agentMode) return [];
    if (!isAgentMode(mode, this.settings.autopilot))
      return [
        {
          type: "notice",
          severity: "warning",
          title: `Copilot asked for ${mode} mode, which is off in AI Leash's settings`,
        },
      ];
    await this.setConfigOption(AGENT_MODE_CONFIG_ID, mode);
    this.host.configChanged();
    return [];
  }

  /** A command changed Copilot's settings: show the model, effort and mode as they are now. */
  private async refreshOptions(): Promise<void> {
    try {
      const current = await this.session.rpc.model.getCurrent();
      if (current.modelId) this.model = current.modelId;
      this.effort = current.reasoningEffort;
      const mode = await this.session.rpc.mode.get();
      if (isAgentMode(mode, true)) this.agentMode = mode;
      this.host.configChanged();
    } catch (err) {
      this.log(`acp-copilot: couldn't read the options: ${String(err)}`);
    }
  }

  /** Sends a message as a turn; `after` follows the user message. */
  private async send(
    message: MessageOptions,
    after: LeashEvent[] = [],
  ): Promise<TurnEnd> {
    const done = new Promise<TurnEnd>((resolve) => {
      this.turn = {
        buffer: [],
        aborted: false,
        ...(this.stale ? { waitStart: true } : {}),
        streamed: new Map(),
        replies: [],
        finish: (end) => {
          this.turn = undefined;
          resolve(end);
          void this.refreshPolicy();
        },
      };
    });
    const turn = this.turn as Turn;
    let messageId: string;
    try {
      messageId = await this.session.send(message);
    } catch (err) {
      this.turn = undefined;
      throw err;
    }
    this.host.emit({ type: "user_message", messageId });
    for (const e of after) this.emit(e);
    const buffered = turn.buffer ?? [];
    turn.buffer = undefined;
    for (const e of buffered) this.handle(e, turn);
    return done;
  }

  /**
   * The session's selection policy is empty until a turn has warmed the
   * catalog (probed: `ready: false` right after create), and it is the only
   * source of the premium multiplier. After each turn, fold it in and send
   * the options again if anything changed.
   */
  private async refreshPolicy(): Promise<void> {
    try {
      const p = await this.session.rpc.model.getSelectionPolicy();
      if (!p.ready || !p.models.length) return;
      const next = withPolicy(this.catalog, p.models);
      if (JSON.stringify(next) === JSON.stringify(this.catalog)) return;
      this.catalog = next;
      this.host.configChanged();
    } catch (err) {
      this.log(`acp-copilot: selection policy unavailable: ${String(err)}`);
    }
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
    const decision = await this.host.requestPermission(c.ask);
    if (decision === "reject" && req.toolCallId)
      this.rejected.add(req.toolCallId);
    return c.result(decision);
  };

  /**
   * `ask_user` in its elicitation variant: one form for all of the
   * model's questions. Copilot's schema (`enum` single-select, `array` of
   * `items.enum` multi-select) is already ACP's, so it goes through as is.
   * URL-mode requests aren't supported and are dismissed.
   */
  private readonly onElicitation = async (
    ctx: ElicitationContext,
  ): Promise<ElicitationResult> => {
    if (ctx.mode === "url" || !ctx.requestedSchema) return { action: "cancel" };
    const schema = ctx.requestedSchema as unknown as Partial<
      ElicitationAsk["requestedSchema"]
    >;
    const a = await this.host.elicit({
      message: ctx.message,
      requestedSchema: {
        ...schema,
        type: "object",
        properties: schema.properties ?? {},
      },
      ...(this.askCall ? { toolCallId: this.askCall } : {}),
    });
    return a.action === "accept"
      ? {
          action: "accept",
          content: a.content as NonNullable<ElicitationResult["content"]>,
        }
      : { action: a.action };
  };

  /**
   * Plan approval: a permission request whose description is the plan, and
   * the plan's approval state once the user answers (it was shown pending
   * on `exit_plan_mode.requested`). Approving continues interactively
   * (never autopilot unless the setting allows it); rejecting sends the
   * user's feedback when they gave some, and the model revises the plan and
   * asks again (probed).
   */
  private readonly onExitPlanMode = async (
    req: ExitPlanModeRequest,
  ): Promise<ExitPlanModeResult> => {
    const answer = await this.host.askPermission({
      title: "Approve this plan?",
      description: req.planContent || req.summary,
      ...(this.planCall ? { toolCallId: this.planCall } : {}),
      subject: {
        type: "tool_call",
        title: "Present the plan",
        kind: "switch_mode",
        rawInput: { summary: req.summary },
      },
    });
    const { decision, feedback } = answer;
    const approved = decision === "allow_once" || decision === "allow_always";
    this.emit({
      type: "plan",
      planId: PROPOSAL_PLAN_ID,
      markdown: req.planContent || req.summary,
      approval: approved ? "approved" : "rejected",
    });
    if (!approved)
      return { approved: false, ...(feedback ? { feedback } : {}) };
    const allowed = req.actions.filter(
      (a) => a !== "autopilot" || this.settings.autopilot,
    );
    const action = allowed.includes(req.recommendedAction)
      ? req.recommendedAction
      : allowed.includes("interactive")
        ? "interactive"
        : allowed[0];
    return { approved: true, ...(action ? { selectedAction: action } : {}) };
  };

  /** Every SDK event; only the running turn's are mapped. */
  onEvent(e: SessionEvent): void {
    const root = !(e as { agentId?: string }).agentId;
    // Commands an SDK client or extension registered, or built-ins that
    // became available: the list is read again.
    if (e.type === "commands.changed")
      void this.loadCommands().then((changed) => {
        if (changed)
          this.emit({ type: "commands", commands: this.availableCommands() });
      });
    const turn = this.turn;
    if (!turn || turn.ended) {
      if (root && e.type === "session.idle") this.stale = false;
      return;
    }
    if (turn.buffer) {
      turn.buffer.push(e);
      return;
    }
    this.handle(e, turn);
  }

  /** Whether `e` is the tail of a cancelled turn (`Turn.waitStart`). */
  private staleTail(e: SessionEvent, turn: Turn): boolean {
    if (!turn.waitStart || (e as { agentId?: string }).agentId) return false;
    if (e.type === "user.message") {
      turn.waitStart = false;
      this.stale = false;
      return false;
    }
    if (e.type === "session.idle") {
      turn.waitStart = false;
      this.stale = false;
    }
    return true;
  }

  private emit(e: LeashEvent): void {
    this.host.emit(e);
  }

  /**
   * `update_todo`'s list as the to-do plan (`todoEntries`). A list with no
   * checklist items is sent as it was written; an empty one removes it.
   */
  private todos(args: unknown): void {
    const markdown = (args as { todos?: unknown } | undefined)?.todos;
    if (typeof markdown !== "string") return;
    if (!markdown.trim()) {
      this.emit({ type: "plan_removed", planId: TODO_PLAN_ID });
      return;
    }
    const entries = todoEntries(markdown);
    this.emit(
      entries.length
        ? { type: "plan", planId: TODO_PLAN_ID, entries }
        : { type: "plan", planId: TODO_PLAN_ID, markdown: markdown.trim() },
    );
  }

  /**
   * `session.todos_changed` is a bare signal (it fires in pairs): read the
   * table and send the list when it changed. Reads run one at a time.
   */
  private todosChanged(): void {
    this.todoRead = this.todoRead
      .then(() => this.session.rpc.plan.readSqlTodos())
      .then(
        ({ rows }) => {
          const entries = sqlTodoEntries(rows ?? []);
          const key = JSON.stringify(entries);
          if (key === this.sqlTodos) return;
          const had = this.sqlTodos !== "[]";
          this.sqlTodos = key;
          if (entries.length)
            this.emit({ type: "plan", planId: TODO_PLAN_ID, entries });
          else if (had)
            this.emit({ type: "plan_removed", planId: TODO_PLAN_ID });
        },
        // No session database: no list.
        () => {},
      );
  }

  /** A sub-agent's key: its `agentId`, bound to a start that had none. */
  private agentKey(agentId: string): string {
    const known = this.agents.get(agentId);
    if (known) return known;
    const key = this.unbound.length === 1 ? this.unbound.shift() : undefined;
    this.agents.set(agentId, key ?? agentId);
    return key ?? agentId;
  }

  /** Emit for the root agent, or into a sub-agent's child session. */
  private emitAs(agent: string, e: SubagentEvent): void {
    if (agent)
      this.emit({ type: "subagent_event", subagentId: agent, event: e });
    else this.emit(e);
  }

  private handle(e: SessionEvent, turn: Turn): void {
    if (turn.ended || this.staleTail(e, turn)) return;
    const agentId = (e as { agentId?: string }).agentId;
    const agent = agentId ? this.agentKey(agentId) : "";
    switch (e.type) {
      case "assistant.message_delta":
        this.stream(turn, agent, "text", e.data.messageId, e.data.deltaContent);
        break;
      case "assistant.message": {
        const text = e.data.content?.trim() ?? "";
        // A summary already sent as the reply, repeated as a message.
        if (!agent && text && text === turn.summary) break;
        if (!agent && text) turn.replies.push(text);
        this.complete(turn, agent, "text", e.data.messageId, e.data.content);
        break;
      }
      case "assistant.reasoning_delta":
        this.stream(
          turn,
          agent,
          "thinking",
          e.data.reasoningId,
          e.data.deltaContent,
        );
        break;
      case "assistant.reasoning":
        this.complete(
          turn,
          agent,
          "thinking",
          e.data.reasoningId,
          e.data.content,
        );
        break;
      case "tool.execution_start": {
        const d = e.data;
        if (TURN_END_TOOLS.has(d.toolName)) {
          this.hidden.add(d.toolCallId);
          // Its summary is the reply when no message said it: autopilot's
          // closing `assistant.message` can come empty, the summary only
          // in the call's arguments.
          const summary = (d.arguments as { summary?: unknown } | undefined)
            ?.summary;
          const text = typeof summary === "string" ? summary.trim() : "";
          if (!agent && text && !turn.replies.includes(text)) {
            turn.summary = text;
            turn.replies.push(text);
            this.complete(turn, agent, "text", d.toolCallId, text);
          }
          break;
        }
        if (
          !agent &&
          d.toolName === "sql" &&
          onlyTodoSql((d.arguments as { query?: unknown } | undefined)?.query)
        ) {
          // The list itself follows from `session.todos_changed`.
          this.hidden.add(d.toolCallId);
          break;
        }
        if (!agent && PLAN_TOOLS.has(d.toolName)) {
          this.hidden.add(d.toolCallId);
          if (d.toolName === "exit_plan_mode") this.planCall = d.toolCallId;
          else this.todos(d.arguments);
          break;
        }
        if (!agent && d.toolName === "ask_user") this.askCall = d.toolCallId;
        const t = describeTool(d, this.setup.cwd);
        this.open.set(d.toolCallId, agent);
        this.emitAs(agent, {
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
        this.emitAs(agent, {
          type: "tool_output",
          toolCallId: e.data.toolCallId,
          text: e.data.text,
        });
        break;
      case "tool.execution_progress":
        if (!this.hidden.has(e.data.toolCallId))
          this.emitAs(agent, {
            type: "tool_progress",
            toolCallId: e.data.toolCallId,
            message: e.data.progressMessage,
          });
        break;
      case "tool.execution_complete": {
        const d = e.data;
        if (this.planCall === d.toolCallId) this.planCall = undefined;
        if (this.askCall === d.toolCallId) this.askCall = undefined;
        if (this.hidden.delete(d.toolCallId)) break;
        const files = this.writes.get(d.toolCallId);
        const printed = this.shellText.get(d.toolCallId) ?? "";
        this.writes.delete(d.toolCallId);
        this.shellText.delete(d.toolCallId);
        this.open.delete(d.toolCallId);
        this.rejected.delete(d.toolCallId);
        this.emitAs(agent, {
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
        // A sub-agent's model calls belong to this turn too: they count.
        const d = e.data;
        // Runtimes that send the account's quota with the call (the
        // `quotaSnapshots` field 2.0.15's types no longer list).
        const snapshots = (d as { quotaSnapshots?: unknown }).quotaSnapshots;
        const pools = quotaPools(snapshots);
        if (pools.length) this.emit({ type: "quota", pools });
        const nanoAiu =
          d.aiCreditsStatus === "unavailable"
            ? undefined
            : d.copilotUsage?.totalNanoAiu;
        this.emit({
          type: "usage",
          usage: {
            model: d.model,
            ...(agent ? { subagentId: agent } : {}),
            ...(d.initiator ? { initiator: d.initiator } : {}),
            ...(d.modelDisplayName ? { modelName: d.modelDisplayName } : {}),
            ...(d.provider?.label ? { provider: d.provider.label } : {}),
            ...(d.reasoningEffort ? { effort: d.reasoningEffort } : {}),
            ...(d.isAuto ? { auto: true } : {}),
            // The server's charge for the call; 1e9 nano AI units a credit.
            ...(nanoAiu !== undefined ? { aiCredits: nanoAiu / 1e9 } : {}),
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
      case "subagent.started": {
        // Keyed by its `agentId` when the start carries one, else by the
        // spawning call (the next unknown `agentId` is bound to it).
        const key = agentId ?? `call:${e.data.toolCallId}`;
        if (!agentId) this.unbound.push(key);
        else this.agents.set(agentId, key);
        this.emit({
          type: "subagent",
          subagentId: key,
          title: e.data.agentDisplayName || e.data.agentName,
          ...(e.data.agentDescription
            ? { description: e.data.agentDescription }
            : {}),
          state: "running",
        });
        break;
      }
      case "subagent.completed":
        this.emit({
          type: "subagent",
          subagentId: agent || this.keyOfCall(e.data.toolCallId),
          state: "idle",
          stopReason: e.data.cancelled ? "cancelled" : "end_turn",
        });
        break;
      case "subagent.failed":
        this.emit({
          type: "subagent",
          subagentId: agent || this.keyOfCall(e.data.toolCallId),
          state: "idle",
          stopReason: "error",
          error: e.data.error,
        });
        break;
      case "exit_plan_mode.requested":
        // The decision follows from `onExitPlanMode`.
        if (agent) break;
        this.emit({
          type: "plan",
          planId: PROPOSAL_PLAN_ID,
          markdown: e.data.planContent || e.data.summary,
          approval: "pending",
        });
        break;
      case "session.mode_changed":
        // Copilot changes mode itself too (leaving plan mode once the plan
        // is approved): the client's picker follows.
        if (agent || e.data.newMode === this.agentMode) break;
        this.agentMode = e.data.newMode as AgentMode;
        this.host.configChanged();
        break;
      case "session.compaction_start":
        if (agent) break;
        this.emit({
          type: "compaction",
          compactionId: e.data.compactionAttemptId ?? e.id,
          status: "in_progress",
        });
        break;
      case "session.compaction_complete":
        if (agent) break;
        this.emit({
          type: "compaction",
          compactionId: e.data.compactionAttemptId ?? e.id,
          status: e.data.success ? "completed" : "failed",
          ...(e.data.summaryContent ? { summary: e.data.summaryContent } : {}),
          ...(e.data.error ? { error: e.data.error } : {}),
        });
        break;
      case "session.usage_info":
        if (agent) break;
        this.emit({
          type: "context",
          used: e.data.currentTokens,
          size: e.data.tokenLimit,
        });
        break;
      case "session.info":
        if (agent || !showsInfo(e.data.infoType, e.ephemeral === true)) break;
        if (
          e.data.infoType === "configuration" &&
          echoesExcludedTools(e.data.message, excludedFor(this.setup))
        )
          break;
        // What `copilot --acp` sends as untagged "Info: …" reply text.
        this.emit({
          type: "notice",
          severity: "info",
          title: e.data.message,
          ...(e.data.tip ? { description: e.data.tip } : {}),
          meta: { infoType: e.data.infoType },
        });
        break;
      case "session.warning":
        if (agent) break;
        this.emit({
          type: "notice",
          severity: "warning",
          title: e.data.message,
          meta: { warningType: e.data.warningType },
        });
        break;
      case "session.error": {
        if (agent) break;
        turn.error = e.data.message;
        turn.errorData = limitData(e.data);
        // A quota error says nothing of when it lifts; the session's quota
        // snapshot does.
        const d = e.data;
        if (d.errorType === "quota")
          turn.limitRead = this.quotaResetsAt().then((resetsAt) => {
            turn.errorData = limitData(d, Date.now(), resetsAt);
          });
        this.emit({ type: "notice", severity: "error", title: e.data.message });
        break;
      }
      case "abort":
        if (!agent) turn.aborted = true;
        break;
      case "session.todos_changed":
        this.todosChanged();
        break;
      // After an abort the SDK says `assistant.idle {aborted}` at once, but
      // holds `session.idle` while a background shell runs: when it ends,
      // the model is told and answers, and only then is the session idle
      // (probed on 2.0.15; a dev server would hold it forever). The turn is
      // cancelled at the first; what follows is dropped (`stale`).
      case "assistant.idle":
        if (!agent && (e.data as { aborted?: boolean }).aborted) {
          if (!this.endTurn(turn, true)) break;
          this.stale = true;
        }
        break;
      case "session.idle":
        if (agent) break;
        this.endTurn(turn, e.data.aborted);
        break;
      case "session.quota_observation":
        void this.readQuota();
        break;
    }
  }

  /** Ends the turn once; false when it had already ended. */
  private endTurn(turn: Turn, aborted?: boolean): boolean {
    if (turn.ended) return false;
    turn.ended = true;
    this.closeRejected();
    const end = (): TurnEnd =>
      turn.aborted || aborted
        ? { stopReason: "cancelled" }
        : turn.error
          ? {
              stopReason: "error",
              message: turn.error,
              ...(turn.errorData ? { data: turn.errorData } : {}),
            }
          : { stopReason: "end_turn" };
    // A to-do list read still in flight, a quota error's reset and the
    // turn's charge go out before the turn ends.
    void Promise.all([this.todoRead, turn.limitRead])
      .then(() => this.charge())
      .then(() => {
        void this.readQuota();
        turn.finish(end());
      });
    return true;
  }

  /** The key a sub-agent started without an `agentId` got. */
  private keyOfCall(toolCallId: string): string {
    const key = `call:${toolCallId}`;
    const i = this.unbound.indexOf(key);
    if (i >= 0) this.unbound.splice(i, 1);
    return key;
  }

  /**
   * Calls the user rejected that the SDK never finished (it can end the
   * turn as cancelled instead): close them as rejected rather than leave
   * acp-core to close them as cancelled, so the result says what happened.
   */
  private closeRejected(): void {
    for (const id of this.rejected) {
      const agent = this.open.get(id);
      if (agent === undefined) continue;
      this.emitAs(agent, {
        type: "tool_end",
        toolCallId: id,
        status: "failed",
        output: [{ type: "text", text: "Rejected" }],
      });
    }
    this.rejected.clear();
    this.open.clear();
  }

  /** A streamed chunk of reply or reasoning text. */
  private stream(
    turn: Turn,
    agent: string,
    type: "text" | "thinking",
    id: string,
    text: string,
  ): void {
    if (!text) return;
    turn.streamed.set(id, (turn.streamed.get(id) ?? "") + text);
    this.emitAs(agent, { type, messageId: id, text });
  }

  /**
   * The full text of a message. With streaming on it repeats the deltas, so
   * only what they didn't cover is sent; with streaming off it's the text.
   */
  private complete(
    turn: Turn,
    agent: string,
    type: "text" | "thinking",
    id: string,
    full: string,
  ): void {
    const seen = turn.streamed.get(id) ?? "";
    const rest = full.startsWith(seen) ? full.slice(seen.length) : "";
    turn.streamed.set(id, full);
    if (rest) this.emitAs(agent, { type, messageId: id, text: rest });
  }
}

/**
 * A usage limit as the error data ACP clients read (`errorKind:
 * "rate_limit"`): Copilot's `errorType: "rate_limit"` ("CAPI rate limits",
 * `ErrorData` in `session-events.d.ts`) or `"quota"` (an exhausted quota,
 * HTTP 402), its `errorCode` as the limit's type and when it resets: after
 * the wait the provider suggested (`retryAfterSeconds`), or for a quota
 * `quotaResetsAt` (Unix seconds, from the quota snapshot). Other errors
 * (capacity, policy, …) carry no data.
 */
export function limitData(
  d: Extract<SessionEvent, { type: "session.error" }>["data"],
  nowMs = Date.now(),
  quotaResetsAt?: number,
): Record<string, unknown> | undefined {
  if (d.errorType !== "rate_limit" && d.errorType !== "quota") return undefined;
  const resetsAt =
    d.retryAfterSeconds !== undefined
      ? Math.ceil(nowMs / 1000 + d.retryAfterSeconds)
      : d.errorType === "quota"
        ? quotaResetsAt
        : undefined;
  const rateLimit = {
    ...(d.errorCode ? { rateLimitType: d.errorCode } : {}),
    ...(resetsAt !== undefined ? { resetsAt } : {}),
  };
  return {
    errorKind: "rate_limit",
    ...(Object.keys(rateLimit).length ? { rateLimit } : {}),
  };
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
    // The diff is the result. The SDK's `content` only restates it for the
    // model ("Created file … with N characters"), so it isn't repeated.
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
    else if (p.type === "image") {
      const name = p.uri?.split("/").pop();
      attachments.push({
        type: "blob",
        data: p.data,
        mimeType: p.mimeType,
        ...(name ? { displayName: decodeURIComponent(name) } : {}),
      });
    } else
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

/** The session's running charge totals (`usage.getMetrics`). */
interface ChargeTotals {
  premiumRequests: number;
  nanoAiu?: number;
}

/** How much a running total grew; a total that went down started over. */
function growth(now: number, before: number): number {
  return now >= before ? now - before : now;
}
