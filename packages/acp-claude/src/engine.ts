import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import {
  type ConfigSelect,
  type Engine,
  type EngineSession,
  findOnPath,
  InvalidParamsError,
  isExecutable,
  type LeashEvent,
  type McpServerSpec,
  type ModelCallUsage,
  type PermissionLevel,
  type PlanApproval,
  type PlanEntry,
  type PromptPart,
  type QuotaPool,
  type SessionHost,
  type SessionSetup,
  type SessionSummary,
  type SlashCommand,
  type SubagentEvent,
  TODO_PRIORITY,
  type TurnEnd,
  type TurnReport,
} from "@ai-leash/acp-core";
import type {
  CanUseTool,
  HookCallback,
  McpServerConfig,
  ModelUsage,
  Options,
  PermissionMode,
  PermissionResult,
  SDKControlInitializeResponse,
  SDKMessage,
  SDKRateLimitInfo,
  SDKResultMessage,
  SDKUserMessage,
  SlashCommand as SdkSlashCommand,
} from "@anthropic-ai/claude-agent-sdk";
import { claudeHistory, listSessions, type SessionApi } from "./history.js";
import {
  type CatalogModel,
  catalogFrom,
  checkPicks,
  DEFAULT_EFFORT,
  DEFAULT_MODEL,
  EFFORT_CONFIG_ID,
  effortOption,
  effortProblem,
  MODEL_CONFIG_ID,
  modelOption,
  preview,
  rejectPicks,
} from "./models.js";
import {
  AGENT_MODE_CONFIG_ID,
  type AgentMode,
  agentModeOption,
  CLAUDE_MODE,
  isAgentMode,
  permissionMode,
} from "./modes.js";
import { type CanUseToolOptions, toAsk } from "./permissions.js";
import { parseQuestions, questionForm, questionResult } from "./questions.js";
import { ClaudeQuota, type UsageReader } from "./quota.js";
import { writeSeed } from "./seed.js";
import { type ClaudeSettings, DEFAULT_SETTINGS } from "./settings.js";
import {
  isShellTool,
  TASK_OUTPUT_POLL_MS,
  TaskOutputPoll,
  type TaskOutputRead,
} from "./shell-output.js";
import { TaskList } from "./todos.js";
import {
  describeTool,
  EDIT_FILES_TOOL,
  EXPLORE_TOOL,
  editsPlainFiles,
  PLAN_TOOLS,
  PROPOSAL_PLAN_ID,
  resultText,
  TASK_TOOLS,
  TODO_PLAN_ID,
  toolOutput,
} from "./tools.js";

/** The parts of the SDK's `Query` the engine uses (a fake stands in for tests). */
export interface ClaudeQuery extends AsyncIterable<SDKMessage>, UsageReader {
  interrupt(): Promise<unknown>;
  setPermissionMode(
    mode: PermissionMode,
  ): Promise<{ mode?: PermissionMode } | undefined>;
  setModel(model?: string): Promise<void>;
  applyFlagSettings(settings: { effortLevel?: string | null }): Promise<void>;
  initializationResult(): Promise<SDKControlInitializeResponse>;
  close(): void;
  /**
   * `get_task_output`: the end of a shell task's output so far. On the
   * SDK's `Query` at runtime but not in its type (`shell-output.ts`), so
   * optional and feature-detected.
   */
  getTaskOutput?(taskId: string): Promise<TaskOutputRead>;
  /**
   * `cancel_async_message`: takes a message still waiting in Claude Code's
   * queue out of it; false once it's being answered. Not in the SDK's type
   * either.
   */
  cancelAsyncMessage?(uuid: string): Promise<boolean>;
}

/** The SDK functions the engine uses. */
export interface ClaudeSdk extends SessionApi {
  query(params: {
    prompt: AsyncIterable<SDKUserMessage>;
    options: Options;
  }): ClaudeQuery;
}

export interface ClaudeEngineOptions {
  sdk: ClaudeSdk;
  version: string;
  /** The launch settings (`settings.ts`); the defaults when omitted. */
  settings?: ClaudeSettings;
  /** Where problems the client never sees are reported (stderr in the bin). */
  log?: (line: string) => void;
  /** The environment Claude Code runs with (`process.env` in the bin). */
  env?: Record<string, string | undefined>;
  /** Finds an executable on `PATH` (tests replace it). */
  which?: (name: string) => string | undefined;
  /** Reads a text file, or undefined (tests replace it). */
  readText?: (path: string) => string | undefined;
  /** How often a running command's output is read (`TASK_OUTPUT_POLL_MS`). */
  taskOutputPollMs?: number;
}

/**
 * Claude Code's own commands (rows marked `builtin`) that aren't offered,
 * from `claude-agent-acp` 0.118.1 (`claude-code-commands.js`,
 * `HIDDEN_BUILT_IN_COMMANDS`), which found each one broken or meaningless
 * over ACP: `clear` starts a new Claude Code session, so the ACP session
 * id no longer names the conversation (AI Leash's own `/clear` takes the
 * name anyway); `agents`, `__remote-workflow`, `workflow-launch-exec`,
 * `heapdump`, `extra-usage`, `design-consent` and `design-revoke` are
 * hidden from Claude Code's own menu; `auto-mode-setup` is a setup
 * wizard's interface; `fast` answers "not available in the Agent SDK";
 * `color`, `doctor`, `focus` and `reload-plugins` live in Claude Code's
 * terminal. Commands Claude Code itself tags terminal-bound
 * (`terminal_slash_commands` on `system/init`) are left out too.
 */
export const HIDDEN_BUILT_IN_COMMANDS: ReadonlySet<string> = new Set([
  "clear",
  "agents",
  "__remote-workflow",
  "workflow-launch-exec",
  "heapdump",
  "extra-usage",
  "design-consent",
  "design-revoke",
  "auto-mode-setup",
  "fast",
  "color",
  "doctor",
  "focus",
  "reload-plugins",
]);

/** The slash commands offered to the client (see `HIDDEN_BUILT_IN_COMMANDS`). */
export function offeredCommands(
  commands: readonly SdkSlashCommand[],
  terminal: readonly string[] = [],
): SlashCommand[] {
  const seen = new Set<string>();
  const out: SlashCommand[] = [];
  for (const c of commands) {
    if (terminal.includes(c.name)) continue;
    if (c.builtin && HIDDEN_BUILT_IN_COMMANDS.has(c.name)) continue;
    // ACP command names can't hold whitespace (MCP prompts are "x (MCP)").
    if (/\s/.test(c.name) || seen.has(c.name)) continue;
    seen.add(c.name);
    out.push({
      name: c.name,
      description: c.description,
      ...(c.argumentHint ? { hint: c.argumentHint } : {}),
    });
  }
  return out;
}

function defaultRead(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

/**
 * Claude Code as an acp-core engine, on `@anthropic-ai/claude-agent-sdk`.
 * All Claude knowledge (message types, tool names, permission modes) stays
 * in this package; acp-core only sees `LeashEvent`s.
 *
 * One SDK `query()` per session, fed by a held-open stream of user
 * messages, so the session's model catalog, commands, `interrupt()`,
 * `setModel()` and `setPermissionMode()` work before and between turns
 * (`claude-config.md` §5, §6).
 */
/** What Claude is told of `Write` when the client has its own file tools. */
const WRITE_IS_FOR_PLANS =
  "The Write tool is only for the plan file in plan mode. Create and change files with AI Leash's edit_files, or with Bash outside the project.";

/**
 * Goes with `clientFileEdits`. In Full access Claude Code tells Claude that it
 * can read with `cat` and `sed -n` and edit with `sed`, heredocs and scripts,
 * and Claude then drifts back to those.
 */
const FILE_TOOLS_FIRST =
  "Read and search the project's files with AI Leash's explore, and change them with its edit_files. This also holds where you're told that you can do so through Bash (cat, head, sed, grep, find, heredocs, scripts), as in bypass permissions mode: the user only sees a diff of what edit_files changes. If explore cuts an answer, raise its max_output or read the ranges it names, rather than going to Bash. Use Bash to run things (tests, builds, git), and for files outside the project.";

export class ClaudeEngine implements Engine {
  readonly info;
  readonly history;
  /** Images go to Claude as base64 `image` blocks. */
  readonly images = true;
  readonly fileEdits = true;
  /**
   * `rate_limit_event`s and the usage read become quota snapshots, one for
   * the login across every session (`quota.ts`).
   */
  readonly quota = true;
  readonly limits: ClaudeQuota;
  readonly settings: ClaudeSettings;
  /** Folders of the sessions this process knows, for the history calls. */
  private readonly dirs = new Map<string, string>();
  /** Open sessions, each holding a Claude Code process (`dispose`). */
  readonly sessions = new Set<ClaudeEngineSession>();
  private catalogCache?: Promise<{
    models: CatalogModel[];
  }>;

  get taskOutputPollMs(): number {
    return this.options.taskOutputPollMs ?? TASK_OUTPUT_POLL_MS;
  }

  constructor(private readonly options: ClaudeEngineOptions) {
    this.info = {
      name: "leash-acp-claude",
      title: "Claude Code (AI Leash)",
      version: options.version,
    };
    this.settings = options.settings ?? DEFAULT_SETTINGS;
    this.history = claudeHistory(options.sdk, (id) => this.dirs.get(id));
    this.limits = new ClaudeQuota(
      () => [...this.sessions].find((s) => s.openQuery)?.openQuery,
      (line) => this.log(line),
    );
  }

  watchQuota(listener: (pools: QuotaPool[]) => void): void {
    this.limits.watch(listener);
  }

  quotaStatus(): Promise<QuotaPool[]> {
    return this.limits.status();
  }

  private readonly log = (line: string) => this.options.log?.(line);

  private get env(): Record<string, string | undefined> {
    return this.options.env ?? process.env;
  }

  /**
   * The Claude Code the sessions run (`settings.executable`), checked
   * before anything starts, so a missing one fails with what to do instead
   * of a spawn error.
   */
  executable(): string | undefined {
    const choice = this.settings.executable;
    if (choice === "bundled") return undefined;
    if (choice === "path") {
      const found = (this.options.which ?? ((n) => findOnPath(n, this.env)))(
        "claude",
      );
      if (!found)
        throw new Error(
          "Claude Code isn't installed: no `claude` on PATH. Install Claude Code, or start the adapter with --claude-executable=<path to claude> (or --claude-executable=bundled for the copy the Claude Agent SDK ships).",
        );
      return found;
    }
    if (!isExecutable(choice)) {
      throw new Error(
        `Claude Code isn't at ${choice} (--claude-executable): no executable there.`,
      );
    }
    return choice;
  }

  /**
   * Who serves Claude Code's models, from its documented provider switches
   * (`CLAUDE_CODE_USE_BEDROCK`, `_VERTEX`, `_FOUNDRY`); Anthropic's API
   * otherwise.
   */
  apiProvider(): string {
    const on = (k: string) => {
      const v = this.env[k];
      return v !== undefined && v !== "" && v !== "0" && v !== "false";
    };
    if (on("CLAUDE_CODE_USE_BEDROCK")) return "Amazon Bedrock";
    if (on("CLAUDE_CODE_USE_VERTEX")) return "Google Vertex AI";
    if (on("CLAUDE_CODE_USE_FOUNDRY")) return "Microsoft Foundry";
    return "Anthropic";
  }

  /** Options every query gets, sessions and discovery alike. */
  baseOptions(cwd: string): Options {
    const executable = this.executable();
    const s = this.settings;
    return {
      cwd,
      ...(executable ? { pathToClaudeCodeExecutable: executable } : {}),
      settingSources: [...s.settingSources],
      env: {
        ...this.env,
        // AI Leash's memory only (Q12): Claude Code's auto-memory stays off.
        ...(s.autoMemory ? {} : { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" }),
        // `session_state_changed` messages, which say when a turn is over
        // and when Claude Code starts working on its own (`onSystem`).
        // Claude Code 2.1.352 sends none without this, whatever the SDK
        // sets (checked live: just `result`, no `running` or `idle`).
        CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: "1",
      },
      stderr: (data) => this.log(`claude: ${data.trimEnd()}`),
    };
  }

  /**
   * The model catalog, no session needed: a held-open query that is never
   * sent a message, asked `initializationResult()` and closed. Probed: no
   * `system/init`, no transcript and no session folder are created
   * (`claude-config.md` §5); it doesn't persist (`persistSession: false`)
   * and loads no settings files, so no user hooks run. Kept for the
   * process: the catalog belongs to the Claude Code binary.
   */
  catalog(cwd: string): Promise<{ models: CatalogModel[] }> {
    this.catalogCache ??= (async () => {
      const inbox = new Inbox();
      const q = this.options.sdk.query({
        prompt: inbox,
        options: {
          ...this.baseOptions(cwd),
          persistSession: false,
          permissionMode: "default",
        },
      });
      try {
        const init = await q.initializationResult().catch((err: unknown) => {
          throw new Error(startError(err));
        });
        return { models: catalogFrom(init.models) };
      } finally {
        inbox.end();
        q.close();
      }
    })().catch((err: unknown) => {
      this.catalogCache = undefined;
      throw err;
    });
    return this.catalogCache;
  }

  async createSession(setup: SessionSetup, host: SessionHost) {
    const session = await this.prepare(setup, host);
    const sessionId = randomUUID();
    this.dirs.set(sessionId, setup.cwd);
    // The earlier conversation, if any, is a session of its own to resume:
    // it's in place before Claude Code starts, so before the first prompt.
    const seed = setup.seedHistory?.length
      ? await writeSeed(
          this.options.sdk,
          setup.seedHistory,
          { sessionId, cwd: setup.cwd, version: this.info.version },
          this.env,
        )
      : undefined;
    try {
      await session.start(sessionId, seed !== undefined);
    } catch (err) {
      // No session came of it: don't leave one in Claude Code's list.
      if (seed) await rm(seed, { force: true });
      throw err;
    }
    return session;
  }

  async resumeSession(
    sessionId: string,
    setup: SessionSetup,
    host: SessionHost,
  ) {
    const session = await this.prepare(setup, host);
    this.dirs.set(sessionId, setup.cwd);
    // A session that was never prompted has no transcript, and `resume` of
    // it fails ("No conversation found", probed): it starts under its own
    // id instead, which Claude Code accepts for a new session (`sessionId`).
    const transcript = await this.options.sdk
      .getSessionMessages(sessionId, { dir: setup.cwd })
      .catch(() => []);
    const known = transcript.length > 0;
    // Claude Code doesn't keep a session's model across a resume: without
    // a pick, the model that last answered in the transcript continues.
    if (!setup.configPicks?.[MODEL_CONFIG_ID])
      session.continueModel(lastModel(transcript));
    await session.start(sessionId, known);
    return session;
  }

  private async prepare(setup: SessionSetup, host: SessionHost) {
    const { models } = await this.catalog(setup.cwd);
    const { [AGENT_MODE_CONFIG_ID]: mode, ...rest } = setup.configPicks ?? {};
    const { picks, rejected } = checkPicks(models, rest);
    if (mode !== undefined && !isAgentMode(mode))
      rejected.push({
        id: AGENT_MODE_CONFIG_ID,
        value: mode,
        reason: `No agent mode ${mode}`,
      });
    const model = models.find((m) => m.id === (picks.model ?? DEFAULT_MODEL));
    if (
      setup.permissionLevel === "auto-review" &&
      model?.autoMode === "unavailable"
    )
      rejected.push({
        id: "permission-level",
        value: "auto-review",
        reason: `Auto-review isn't available on ${model.name}`,
      });
    rejectPicks(rejected);
    const session = new ClaudeEngineSession(
      setup,
      host,
      this,
      models,
      picks,
      (mode as AgentMode | undefined) ?? "agent",
      this.log,
    );
    this.sessions.add(session);
    return session;
  }

  /**
   * The client hung up: ends every session's Claude Code process, which
   * would otherwise keep the adapter running after its client is gone.
   */
  async dispose(): Promise<void> {
    await Promise.all([...this.sessions].map((s) => s.close()));
  }

  /** The append that goes after Claude Code's own system prompt. */
  systemAppend(setup: SessionSetup): string | undefined {
    const parts: string[] = [];
    if (setup.systemPrompt) parts.push(setup.systemPrompt);
    // Claude Code never reads AGENTS.md (`claude-config.md` §3): fold it in
    // unless the client's prompt already carries the project's instructions.
    if (this.settings.agentsMd && !setup.projectInstructionsInPrompt) {
      const text = (this.options.readText ?? defaultRead)(
        join(setup.cwd, "AGENTS.md"),
      );
      if (text?.trim())
        parts.push(`# Project instructions (AGENTS.md)\n\n${text.trim()}`);
    }
    if (setup.clientFileEdits)
      parts.push(`${FILE_TOOLS_FIRST} ${WRITE_IS_FOR_PLANS}`);
    return parts.length ? parts.join("\n\n---\n\n") : undefined;
  }

  get sdk(): ClaudeSdk {
    return this.options.sdk;
  }

  async listSessions(filter: { cwd?: string }): Promise<SessionSummary[]> {
    return listSessions(this.options.sdk, filter);
  }

  async sessionOptions(cwd: string): Promise<ConfigSelect[]> {
    return (await this.previewConfig(cwd, {})).options;
  }

  async previewConfig(cwd: string, picks: Record<string, string>) {
    const { [AGENT_MODE_CONFIG_ID]: mode, ...rest } = picks;
    const p = preview((await this.catalog(cwd)).models, rest);
    const ok = mode === undefined || isAgentMode(mode);
    return {
      options: [
        ...p.options,
        agentModeOption(
          ok && mode !== undefined ? (mode as AgentMode) : "agent",
        ),
      ],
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
}

/** A held-open prompt stream: messages go in as the user sends them. */
export class Inbox implements AsyncIterable<SDKUserMessage> {
  private readonly queue: SDKUserMessage[] = [];
  private wake?: () => void;
  private ended = false;

  push(m: SDKUserMessage): void {
    this.queue.push(m);
    this.wake?.();
  }

  end(): void {
    this.ended = true;
    this.wake?.();
  }

  async *[Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    while (true) {
      const next = this.queue.shift();
      if (next) {
        yield next;
        continue;
      }
      if (this.ended) return;
      await new Promise<void>((r) => {
        this.wake = r;
      });
      this.wake = undefined;
    }
  }
}

interface Turn {
  messageId: string;
  cancelled: boolean;
  /** `SDKAssistantMessage.error` of the turn's last failed model call. */
  errorKind?: string;
  /** A usage limit refused a request this turn (`rate_limit_event` `rejected`). */
  limited?: SDKRateLimitInfo;
  /**
   * How the turn ended, by its latest `result`, while Claude Code is still
   * running after it (see `onResult`): the turn ends on its `idle` state.
   */
  held?: TurnEnd;
  finish(end: TurnEnd): void;
}

/** One streamed content block of an API message. */
interface StreamBlock {
  type: "text" | "thinking";
  messageId: string;
  text: string;
  /** The full block arrived (`assistant` message): nothing more to add. */
  done: boolean;
}

interface OpenTool {
  name: string;
  input: unknown;
  /** The sub-agent it belongs to (its Agent call's id), or "". */
  agent: string;
}

/** A task that isn't a sub-agent: a shell command, a Monitor, … */
interface Task {
  description: string;
  /** Claude Code's `task_type` (`local_bash` for a shell command). */
  type?: string;
  /** In the background (its end is a notice), or a call's foreground command. */
  background: boolean;
  /** The foreground command's call, whose output is being read. */
  toolUseId?: string;
}

/**
 * Login problems, matched on what Claude Code tells the user to do ("Not
 * logged in · Please run /login", "Login expired · Run /login …"), the
 * rule `claude-agent-acp` 0.118.1 uses (`isLoginRequiredText`).
 */
export function isLoginText(text: string): boolean {
  return /\brun \/login\b/i.test(text);
}

const NOT_SIGNED_IN =
  "Claude Code isn't authenticated. Set ANTHROPIC_API_KEY (or a cloud provider Claude Code supports) for the adapter, or run `claude` in a terminal and sign in.";

export class ClaudeEngineSession implements EngineSession {
  private id = "";
  private query?: ClaudeQuery;
  private inbox?: Inbox;
  private reader?: Promise<void>;
  private level: PermissionLevel;
  private turn?: Turn;
  /**
   * Claude Code's own session state (`session_state_changed`), once it has
   * sent one: its `idle` is what says a turn is over (see `onResult`).
   * Unset for a CLI that doesn't send them.
   */
  private sessionState?: "idle" | "running" | "requires_action";
  /**
   * Claude Code is working with no prompt of ours open (`own_turn`): it
   * picked up a background task or agent it was waiting on, after the turn
   * that started it ended.
   */
  private ownRun = false;
  /** Launched with `allowDangerouslySkipPermissions` (Full access). */
  private bypassAllowed = false;
  /** Whether Claude Code has a transcript for this session (resume, not new). */
  private persisted = false;
  private model: string;
  private effort?: string;
  /** The concrete model that last answered (`system/init`, `assistant`). */
  private effective?: string;
  private commands: SlashCommand[] = [];
  private terminalCommands: string[] = [];
  /** Content blocks of each API message, for streamed-then-complete text. */
  private readonly blocks = new Map<string, StreamBlock[]>();
  /** API message id of each stream's current message (by parent tool id). */
  private readonly streaming = new Map<string, string>();
  private readonly open = new Map<string, OpenTool>();
  /**
   * The root agent's plan tools (`PLAN_TOOLS`) by call id: shown as the plan
   * (`plan` events), never as tool calls.
   */
  private readonly planTools = new Map<
    string,
    { name: string; input: unknown }
  >();
  /** The task tools' list (`TASK_TOOLS`), sent as the to-do plan. */
  private readonly taskList = new TaskList();
  /** Tasks that aren't sub-agents, by task id. */
  private readonly tasks = new Map<string, Task>();
  /** Live output reads of running commands, by their call's id. */
  private readonly polls = new Map<string, TaskOutputPoll>();
  /** Sub-agent tasks: task id → the Agent call's id. */
  private readonly agents = new Map<string, string>();
  /** The ExitPlanMode call the user approved: re-assert the level after it. */
  private approvedPlan?: string;
  /** The compaction running (`compacting` status seen, no boundary yet). */
  private compaction?: string;
  /**
   * The summary `PostCompact` gave while a compaction ran, for its
   * boundary; and the compaction the last boundary ended, for a summary
   * that comes after it (until the turn's `result`).
   */
  private compactSummary?: string;
  /** The effort the latest turn ran at, from the `Stop` hook. */
  private turnEffort?: string;
  private compacted?: string;
  private lastLimit?: SDKRateLimitInfo;
  /** Cumulative per-query figures, for per-turn deltas. */
  private queryCost = 0;
  private costBase = 0;
  private modelTotals = new Map<string, ModelUsage>();
  /** The last root API call's usage, for the context gauge. */
  private lastCall?: { model: string; used: number };
  /** Each agent's API call being streamed (`message_start` on): its usage so far. */
  private readonly calls = new Map<string, { model: string; usage: Usage }>();
  /** Denied tool calls already counted (`result.permission_denials`), by id. */
  private readonly denied = new Set<string>();
  /** New denials the results reported since the last turn ended; undefined: no result. */
  private denials?: number;
  private contextWindows = new Map<string, number>();

  constructor(
    private readonly setup: SessionSetup,
    private readonly host: SessionHost,
    private readonly engine: ClaudeEngine,
    private catalog: CatalogModel[],
    picks: { model?: string; effort?: string },
    private agentMode: AgentMode,
    private readonly log: (line: string) => void,
  ) {
    this.level = setup.permissionLevel;
    this.model = picks.model ?? DEFAULT_MODEL;
    this.effort = picks.effort;
  }

  get sessionId(): string {
    return this.id;
  }

  /**
   * Resume on `model` (a concrete id from the transcript): the catalog row
   * standing for it, the default row first, then an alias, then the id.
   */
  continueModel(model: string | undefined): void {
    if (!model) return;
    const row =
      this.catalog.find(
        (m) => m.id === DEFAULT_MODEL && m.resolved === model,
      ) ??
      this.catalog.find((m) => m.resolved === model) ??
      this.catalog.find((m) => m.id === model);
    if (row) this.model = row.id;
  }

  /** Query options for this session (see `settings.ts` for each default). */
  queryOptions(resume: boolean): Options {
    const s = this.engine.settings;
    const append = this.engine.systemAppend(this.setup);
    const mode = permissionMode(this.level, this.agentMode);
    const servers = mcpServers(this.setup.mcpServers);
    const disallowed = [
      ...(s.askUser === "off" ? ["AskUserQuestion"] : []),
      // The client's sub-agents replace Claude Code's: offered both, Claude
      // sometimes takes its own `Agent` (also named `Task`) whatever the
      // system prompt says (probed on 2.1.352: 3 of 33 runs; none with it
      // off).
      ...(this.setup.clientSubAgents ? ["Agent"] : []),
      // The client's messaging replaces Claude Code's: `SendMessage` and
      // `ListAgents` reach its own agents and other local Claude sessions.
      ...(this.setup.clientMessaging ? ["SendMessage", "ListAgents"] : []),
      // The client's `edit_files` replaces this. `Write` stays for the plan
      // file only (`onFileTool`): with it off, Claude writes that with `Bash`,
      // which plan mode refuses (probed on 2.1.352).
      ...(this.setup.clientFileEdits ? ["Edit"] : []),
    ];
    return {
      ...this.engine.baseOptions(this.setup.cwd),
      ...(resume ? { resume: this.id } : { sessionId: this.id }),
      ...(this.model !== DEFAULT_MODEL ? { model: this.model } : {}),
      ...(this.effort ? { effort: this.effort as Options["effort"] } : {}),
      ...(s.fallbackModel ? { fallbackModel: s.fallbackModel } : {}),
      ...(s.maxBudgetUsd !== undefined ? { maxBudgetUsd: s.maxBudgetUsd } : {}),
      // Always explicit: left out, Claude Code may pick `auto` itself
      // (`sdk.d.ts`, `claude-interactions.md` §2).
      permissionMode: mode,
      // Full access is gated here: the SDK starts `bypassPermissions` even
      // without this flag (probed), so the flag (and the mode) only go out
      // when the user picked Full access.
      ...(this.level === "full-access"
        ? { allowDangerouslySkipPermissions: true }
        : {}),
      canUseTool: this.onPermission,
      // The SDK's default, spelled out: an option's `preview` is shown as text
      // (`questions.ts`), never as HTML.
      toolConfig: { askUserQuestion: { previewFormat: "markdown" } },
      // The summary a compaction kept: the SDK gives it to this hook only,
      // never in a message (`onPostCompact`).
      // `Stop`: the effort the turn ran at, after Claude Code's own choice
      // (a default pick) or a downgrade for the model (`onStop`).
      hooks: {
        PostCompact: [{ hooks: [this.onPostCompact] }],
        Stop: [{ hooks: [this.onStop] }],
        ...(this.setup.clientFileEdits
          ? {
              PreToolUse: [
                {
                  matcher: `Write|${EDIT_FILES_TOOL}|${EXPLORE_TOOL}`,
                  hooks: [this.onFileTool],
                },
              ],
            }
          : {}),
      },
      // Claude Code's own prompt plus ours, rendered fresh on every start
      // (`snapshot: false`), so a changed append takes effect on the next
      // connect without losing the history (PLAN.md Q11, probed).
      systemPrompt: {
        type: "preset",
        preset: "claude_code",
        ...(append ? { append } : {}),
        snapshot: false,
      },
      includePartialMessages: true,
      ...(servers ? { mcpServers: servers } : {}),
      // The to-do list: Claude Code only offers its task tools when they're
      // named here (`TASK_TOOLS`).
      allowedTools: [...TASK_TOOLS],
      ...(disallowed.length ? { disallowedTools: disallowed } : {}),
    };
  }

  /** Starts (or restarts) the session's query. */
  async start(sessionId: string, resume: boolean): Promise<void> {
    this.id = sessionId;
    this.persisted = resume;
    // A new query counts cost and usage from zero again.
    this.costBase += this.queryCost;
    this.queryCost = 0;
    this.modelTotals.clear();
    this.sessionState = undefined;
    const inbox = new Inbox();
    const options = this.queryOptions(resume);
    const q = this.engine.sdk.query({ prompt: inbox, options });
    this.query = q;
    this.inbox = inbox;
    this.bypassAllowed = options.allowDangerouslySkipPermissions === true;
    this.reader = this.read(q);
    let init: SDKControlInitializeResponse;
    try {
      init = await q.initializationResult();
    } catch (err) {
      this.stop();
      throw new Error(startError(err));
    }
    if (init.models?.length) this.catalog = catalogFrom(init.models);
    this.commands = offeredCommands(init.commands ?? []);
    const current = (init as { current_permission_mode?: string })
      .current_permission_mode;
    if (current === "bypassPermissions" && this.level !== "full-access") {
      this.stop();
      throw new Error(
        "Claude Code started with permissions bypassed, which only Full access allows; refusing the session.",
      );
    }
  }

  /** The SDK query while one runs, for the usage read (`quota.ts`). */
  get openQuery(): ClaudeQuery | undefined {
    return this.query;
  }

  private stop(): void {
    this.stopPolls();
    this.inbox?.end();
    this.query?.close();
    this.query = undefined;
    this.inbox = undefined;
    // The stopped query's own end no longer touches the session (`read`):
    // whatever it had running ends here.
    this.turn?.finish({ stopReason: "cancelled" });
    if (this.ownRun) this.endOwnRun();
  }

  /** Every SDK message, until the query ends. */
  private async read(q: ClaudeQuery): Promise<void> {
    // A query that was replaced (`stop()` then `start()`, as switching to
    // Full access does) keeps streaming for a moment while Claude Code
    // shuts down. Nothing it sends or how it ends belongs to the session
    // anymore: its end used to finish the prompt just sent to the new
    // query as an empty `end_turn` (a resumed sub-agent "finished without
    // a final response" within a second, its request cut off).
    const current = () => this.query === q;
    try {
      for await (const m of q) if (current()) this.handle(m);
    } catch (err) {
      if (!current()) return;
      // Claude Code ends the stream with an error after an interrupt or a
      // deny-and-interrupt (`claude-interactions.md` §1, §6): the turn ended
      // with its `result` already. Anything else ends a running turn.
      const turn = this.turn;
      if (turn)
        turn.finish(
          turn.cancelled
            ? { stopReason: "cancelled" }
            : {
                stopReason: "error",
                message: String((err as Error).message ?? err),
              },
        );
      else this.log(`acp-claude: Claude Code stopped: ${String(err)}`);
    } finally {
      if (current()) {
        // A dead query is replaced on the next prompt.
        this.query = undefined;
        this.inbox = undefined;
        // Claude Code stopped with a turn still open: the result it already
        // sent, if any (held until `idle`); otherwise it went away before
        // finishing, which is not a finished turn.
        const turn = this.turn;
        if (turn)
          turn.finish(
            turn.cancelled
              ? { stopReason: "cancelled" }
              : (turn.held ?? {
                  stopReason: "error",
                  message: "Claude Code stopped before finishing the turn",
                }),
          );
        if (this.ownRun) this.endOwnRun();
      }
    }
  }

  availableCommands(): SlashCommand[] {
    return this.commands;
  }

  configOptions(): ConfigSelect[] {
    const model = this.catalog.find((m) => m.id === this.model);
    const effort = effortOption(model, this.effort);
    return [
      modelOption(this.catalog, this.model, this.effective),
      ...(effort ? [effort] : []),
      agentModeOption(this.agentMode),
    ];
  }

  async setConfigOption(id: string, value: string): Promise<void> {
    if (id === MODEL_CONFIG_ID) {
      const next = this.catalog.find((m) => m.id === value);
      if (!next) throw new InvalidParamsError(`No model ${value}`);
      const q = await this.live();
      await q.setModel(value === DEFAULT_MODEL ? undefined : value);
      this.model = value;
      // `setModel()` returns nothing (probed): the answering model shows on
      // the next message. Until then, what the alias stands for.
      this.effective = next.resolved;
      if (this.effort && !next.efforts.includes(this.effort)) {
        await q.applyFlagSettings({ effortLevel: null });
        this.effort = undefined;
      }
      // Auto mode is per model (`supportsAutoMode`): a model without it
      // can't keep Auto-review, so the session asks first instead.
      if (this.level === "auto-review" && next.autoMode === "unavailable") {
        this.level = "ask-first";
        if (this.agentMode === "agent")
          await this.applyMode(CLAUDE_MODE["ask-first"]);
        this.host.permissionLevelChanged("ask-first");
        this.host.emit({
          type: "notice",
          severity: "warning",
          title: `Auto-review isn't available on ${next.name}`,
          description: "Switched to Ask first.",
        });
      }
      return;
    }
    if (id === EFFORT_CONFIG_ID) {
      const model = this.catalog.find((m) => m.id === this.model);
      const problem = effortProblem(model, value);
      if (problem) throw new InvalidParamsError(problem);
      const q = await this.live();
      await q.applyFlagSettings({
        effortLevel: value === DEFAULT_EFFORT ? null : value,
      });
      this.effort = value === DEFAULT_EFFORT ? undefined : value;
      return;
    }
    if (id === AGENT_MODE_CONFIG_ID) {
      if (!isAgentMode(value))
        throw new InvalidParamsError(`No agent mode ${value}`);
      await this.applyMode(permissionMode(this.level, value));
      this.agentMode = value;
      return;
    }
    throw new InvalidParamsError(`No option ${id}`);
  }

  async setPermissionLevel(level: PermissionLevel): Promise<void> {
    const model = this.catalog.find((m) => m.id === this.model);
    if (level === "auto-review" && model?.autoMode === "unavailable")
      throw new InvalidParamsError(
        `Auto-review isn't available on ${model.name}`,
      );
    if (level === "full-access" && !this.bypassAllowed) {
      // Bypass can only be switched to live in a query launched with the
      // flag (probed); relaunch on the same session, between turns.
      if (this.turn)
        throw new InvalidParamsError(
          "Full access can be turned on once the current turn is over",
        );
      this.level = level;
      this.stop();
      await this.start(this.id, this.persisted);
      return;
    }
    // In plan mode the level applies once the plan is approved.
    if (this.agentMode === "agent") await this.applyMode(CLAUDE_MODE[level]);
    this.level = level;
  }

  /** `setPermissionMode`, checked against the mode Claude Code reports. */
  private async applyMode(mode: PermissionMode): Promise<void> {
    const q = await this.live();
    const r = await q.setPermissionMode(mode);
    if (r?.mode && r.mode !== mode)
      throw new Error(`Claude Code switched to ${r.mode}, not ${mode}`);
  }

  /** The running query, restarted on the same session if it ended. */
  private async live(): Promise<ClaudeQuery> {
    if (!this.query) await this.start(this.id, this.persisted);
    return this.query as ClaudeQuery;
  }

  async prompt(parts: PromptPart[]): Promise<TurnEnd> {
    const q = await this.live();
    void q;
    // A prompt sent while Claude Code still works on its own joins that
    // work: the prompt's turn carries on from here. No `idle` for the run of
    // its own: a client would take it for the prompt's.
    this.ownRun = false;
    const messageId = randomUUID();
    const done = new Promise<TurnEnd>((resolve) => {
      this.turn = {
        messageId,
        cancelled: false,
        finish: (end) => {
          if (this.turn?.messageId !== messageId) return;
          this.turn = undefined;
          resolve(end);
        },
      };
    });
    // Our own uuid on the message: Claude Code keeps it (`claude-history.md`
    // §4), so it is the message's id everywhere (rewind takes it too).
    this.inbox?.push({
      type: "user",
      message: { role: "user", content: toContent(parts) },
      parent_tool_use_id: null,
      uuid: messageId as SDKUserMessage["uuid"],
      session_id: this.id,
      origin: { kind: "human" },
    } as SDKUserMessage);
    this.persisted = true;
    this.host.emit({ type: "user_message", messageId });
    return done;
  }

  async cancel(): Promise<void> {
    const turn = this.turn;
    if (!turn) {
      // Stop on a turn of Claude Code's own: its `idle` ends it.
      if (this.ownRun)
        await this.query?.interrupt().catch((err: unknown) => {
          this.log(`acp-claude: interrupt failed: ${String(err)}`);
          this.endOwnRun();
        });
      return;
    }
    turn.cancelled = true;
    try {
      // A message still waiting behind a run of Claude Code's own would run
      // after an interrupt, so it's taken out of the queue first.
      const withdrawn = await this.query
        ?.cancelAsyncMessage?.(turn.messageId)
        .catch((err: unknown) => {
          this.log(
            `acp-claude: withdrawing the message failed: ${String(err)}`,
          );
          return false;
        });
      await this.query?.interrupt();
      // No result answers a message that was withdrawn.
      if (withdrawn) turn.finish({ stopReason: "cancelled" });
    } catch (err) {
      this.log(`acp-claude: interrupt failed: ${String(err)}`);
      turn.finish({ stopReason: "cancelled" });
    }
  }

  async close(): Promise<void> {
    this.engine.sessions.delete(this);
    this.stop();
    await this.reader?.catch(() => {});
  }

  /**
   * `PostCompact`: the summary the main thread's compaction kept (a
   * sub-agent's own, with `agent_id`, isn't the conversation's). It goes
   * with the compaction's boundary when it comes first, or patches the
   * compaction the boundary already ended.
   */
  private readonly onStop: HookCallback = async (input) => {
    if (input.hook_event_name !== "Stop" || input.agent_id) return {};
    const level = (input as { effort?: { level?: unknown } }).effort?.level;
    if (typeof level === "string") this.turnEffort = level;
    return {};
  };

  /**
   * What the client's file tools (`clientFileEdits`) need of Claude Code:
   *
   * - `explore` only reads, and only the project, so it's never asked about.
   *   An `allowedTools` rule doesn't do that in plan mode (probed).
   * - `edit_files`: Auto-review allows Claude Code's own edits in the folder
   *   without asking its classifier, but not an MCP tool's, so it's allowed
   *   here. Not where the folder keeps settings and hooks, which are run or
   *   obeyed: those stay the classifier's.
   * - `Write` is there for the plan file. Anything else goes to `edit_files`.
   */
  private readonly onFileTool: HookCallback = async (input) => {
    if (input.hook_event_name !== "PreToolUse") return {};
    const decide = (
      permissionDecision: "allow" | "deny",
      permissionDecisionReason?: string,
    ) => ({
      hookSpecificOutput: {
        hookEventName: "PreToolUse" as const,
        permissionDecision,
        ...(permissionDecisionReason ? { permissionDecisionReason } : {}),
      },
    });
    const isPlanning =
      input.permission_mode === "plan" || this.agentMode === "plan";
    if (input.tool_name === EXPLORE_TOOL) return decide("allow");
    if (input.tool_name === "Write")
      return isPlanning ? {} : decide("deny", WRITE_IS_FOR_PLANS);
    const isAllowed =
      this.level === "auto-review" &&
      !isPlanning &&
      editsPlainFiles(input.tool_input);
    return isAllowed ? decide("allow") : {};
  };

  private readonly onPostCompact: HookCallback = async (input) => {
    if (input.hook_event_name !== "PostCompact" || input.agent_id) return {};
    const summary = input.compact_summary.trim();
    if (!summary) return {};
    if (this.compacted && !this.compaction)
      this.emit({
        type: "compaction",
        compactionId: this.compacted,
        status: "completed",
        summary,
      });
    else this.compactSummary = summary;
    return {};
  };

  private readonly onPermission: CanUseTool = async (
    toolName,
    input,
    options,
  ) => {
    if (toolName === "AskUserQuestion")
      return this.askQuestions(input, options);
    if (toolName === "ExitPlanMode") return this.approvePlan(input, options);
    const c = toAsk(toolName, input, options, this.setup.cwd);
    if (options.autoModeUnchecked)
      c.ask.description = [
        c.ask.description,
        "Auto-review couldn't check this call.",
      ]
        .filter(Boolean)
        .join("\n");
    const decision = await untilAborted(
      this.host.requestPermission(c.ask),
      options.signal,
    );
    return this.ending(c.result(decision ?? "cancelled"));
  };

  /** `AskUserQuestion`: one form for all its questions (see `questions.ts`). */
  private async askQuestions(
    input: Record<string, unknown>,
    options: CanUseToolOptions,
  ): Promise<PermissionResult> {
    const questions = parseQuestions(input);
    const answer = await untilAborted(
      this.host.elicit(questionForm(questions, options.toolUseID)),
      options.signal,
    );
    return this.ending(
      questionResult(questions, input, answer ?? { action: "cancel" }),
    );
  }

  /**
   * A deny that stops the turn (a dismissed permission request, which is
   * how AI Leash sends "Deny", or a dismissed question or plan) ends the
   * turn as cancelled: Claude Code
   * then interrupts itself, and its error result and stream error are the
   * expected end (`claude-interactions.md` §1).
   */
  private ending(r: PermissionResult): PermissionResult {
    if (r.behavior === "deny" && r.interrupt && this.turn)
      this.turn.cancelled = true;
    return r;
  }

  /**
   * Plan approval: the plan as `plan_update` with its approval state, and a
   * permission request whose description is the plan. Approving returns
   * Claude Code to the mode it was in before plan mode, not to our level
   * (`claude-interactions.md` §4), so the level is re-asserted once the
   * call finishes. A rejection goes back as the deny message, with the
   * user's feedback when they gave some, and Claude revises the plan.
   */
  private async approvePlan(
    input: Record<string, unknown>,
    options: CanUseToolOptions,
  ): Promise<PermissionResult> {
    const plan = typeof input.plan === "string" ? input.plan : "";
    const show = (approval: PlanApproval) =>
      this.host.emit({
        type: "plan",
        planId: PROPOSAL_PLAN_ID,
        markdown: plan,
        approval,
      });
    show("pending");
    const answer = await untilAborted(
      this.host.askPermission({
        title: "Approve this plan?",
        ...(plan ? { description: plan } : {}),
        ...(options.toolUseID ? { toolCallId: options.toolUseID } : {}),
        subject: {
          type: "tool_call",
          title: "Present the plan",
          kind: "switch_mode",
          rawInput: input,
        },
      }),
      options.signal,
    );
    const decision = answer?.decision;
    const approved = decision === "allow_once" || decision === "allow_always";
    show(approved ? "approved" : "rejected");
    if (approved) {
      this.approvedPlan = options.toolUseID ?? "";
      return { behavior: "allow" };
    }
    if (decision === "cancelled" || decision === undefined)
      return this.ending({
        behavior: "deny",
        message: "The user dismissed the plan.",
        interrupt: true,
      });
    return {
      behavior: "deny",
      message: answer?.feedback
        ? `The user didn't approve this plan. Their feedback: ${answer.feedback}`
        : "The user didn't approve this plan.",
    };
  }

  /** After an approved plan: our agent mode and level again. */
  private async afterPlan(): Promise<void> {
    this.approvedPlan = undefined;
    this.agentMode = "agent";
    try {
      await this.applyMode(CLAUDE_MODE[this.level]);
    } catch (err) {
      this.log(
        `acp-claude: couldn't re-assert the permission level: ${String(err)}`,
      );
    }
    this.host.configChanged();
  }

  private emit(e: LeashEvent): void {
    this.host.emit(e);
  }

  /** Emit for the root agent, or into a sub-agent's child session. */
  private emitAs(agent: string, e: SubagentEvent): void {
    if (agent)
      this.emit({ type: "subagent_event", subagentId: agent, event: e });
    else this.emit(e);
  }

  /** Every SDK message. */
  handle(m: SDKMessage): void {
    switch (m.type) {
      case "stream_event":
        this.onStream(m.parent_tool_use_id ?? "", m.event as StreamEvent);
        return;
      case "assistant": {
        const agent = m.parent_tool_use_id ?? "";
        const msg = m.message as {
          id?: string;
          model?: string;
          content?: ContentBlock[];
          usage?: Usage;
        };
        const apiId = msg.id ?? m.uuid;
        if (m.error && !agent && this.turn) this.turn.errorKind = m.error;
        // Claude Code's own error text ("Not logged in · Please run
        // /login", a usage limit) as a synthetic reply: it ends the turn as
        // its error instead (the result repeats it), never as reply text.
        if (m.error && msg.model === "<synthetic>") return;
        if (!agent && msg.model && msg.model !== "<synthetic>") {
          this.noteModel(msg.model);
          if (msg.usage)
            this.lastCall = { model: msg.model, used: contextUsed(msg.usage) };
        }
        for (const block of msg.content ?? [])
          this.onBlock(agent, apiId, block);
        return;
      }
      case "user":
        this.onUser(m as SDKUserMessage);
        return;
      case "result":
        this.onResult(m);
        return;
      case "rate_limit_event":
        this.onRateLimit(m.rate_limit_info);
        return;
      case "system":
        this.onSystem(m as SystemMessage);
        return;
      default:
        return;
    }
  }

  private noteModel(model: string): void {
    if (model === this.effective) return;
    const expected = this.catalog.find((c) => c.id === this.model)?.resolved;
    const first = this.effective === undefined;
    this.effective = model;
    if (expected && model !== expected && this.engine.settings.fallbackModel)
      this.emit({
        type: "notice",
        severity: "warning",
        title: `Claude Code answered with ${model} instead of ${expected}`,
        description: "The fallback model (--fallback-model) took over.",
      });
    if (!first || (expected && model !== expected)) this.host.configChanged();
  }

  private onStream(agent: string, e: StreamEvent): void {
    if (e.type === "message_start") {
      if (e.message?.id) this.streaming.set(agent, e.message.id);
      if (e.message?.model && e.message.model !== "<synthetic>")
        this.calls.set(agent, {
          model: e.message.model,
          usage: { ...e.message.usage },
        });
      return;
    }
    if (e.type === "message_delta" || e.type === "message_stop") {
      const call = this.calls.get(agent);
      if (call && e.usage) call.usage = { ...call.usage, ...e.usage };
      if (call && e.type === "message_stop") {
        this.calls.delete(agent);
        this.emit({ type: "usage", usage: callUsage(call, agent) });
      }
      return;
    }
    const apiId = this.streaming.get(agent);
    if (!apiId) return;
    const list = this.blocks.get(apiId) ?? [];
    this.blocks.set(apiId, list);
    if (e.type === "content_block_start") {
      const type = e.content_block?.type;
      if (type === "text" || type === "thinking")
        list[e.index ?? list.length] = {
          type,
          messageId: blockId(apiId, type, list),
          text: "",
          done: false,
        };
      return;
    }
    if (e.type === "content_block_delta") {
      const b = list[e.index ?? -1];
      const d = e.delta;
      const text =
        d?.type === "text_delta"
          ? d.text
          : d?.type === "thinking_delta"
            ? d.thinking
            : undefined;
      if (!b || !text) return;
      b.text += text;
      this.emitAs(agent, { type: b.type, messageId: b.messageId, text });
    }
  }

  private onBlock(agent: string, apiId: string, block: ContentBlock): void {
    if (block.type === "text" || block.type === "thinking") {
      const full =
        block.type === "text" ? (block.text ?? "") : (block.thinking ?? "");
      const list = this.blocks.get(apiId) ?? [];
      this.blocks.set(apiId, list);
      // The full block repeats what streamed: send only what it didn't.
      let b = list.find((x) => x && x.type === block.type && !x.done);
      if (!b) {
        b = {
          type: block.type,
          messageId: blockId(apiId, block.type, list),
          text: "",
          done: false,
        };
        list.push(b);
      }
      b.done = true;
      const rest = full.startsWith(b.text) ? full.slice(b.text.length) : "";
      b.text = full.length > b.text.length ? full : b.text;
      if (rest)
        this.emitAs(agent, {
          type: block.type,
          messageId: b.messageId,
          text: rest,
        });
      return;
    }
    if (block.type === "tool_use" && block.id && block.name) {
      if (
        !agent &&
        (PLAN_TOOLS.has(block.name) || loadsPlanTools(block.name, block.input))
      ) {
        this.planTools.set(block.id, { name: block.name, input: block.input });
        if (block.name === "TodoWrite") this.todos(block.input);
        return;
      }
      const d = describeTool(block.name, block.input, this.setup.cwd);
      this.open.set(block.id, { name: block.name, input: block.input, agent });
      this.emitAs(agent, {
        type: "tool_start",
        toolCallId: block.id,
        title: d.title,
        kind: d.kind,
        name: block.name,
        ...(block.input !== undefined ? { rawInput: block.input } : {}),
        ...(d.locations ? { locations: d.locations } : {}),
      });
    }
  }

  /**
   * TodoWrite's list (`TodoWriteInput`, `sdk-tools.d.ts`) as the to-do
   * plan: one entry per to-do, by its `content`. An empty list removes it.
   */
  private todos(input: unknown): void {
    const todos = (input as { todos?: unknown } | undefined)?.todos;
    if (!Array.isArray(todos)) return;
    const entries = todos.flatMap((t): PlanEntry[] => {
      const x = t as { content?: unknown; status?: unknown };
      if (typeof x.content !== "string") return [];
      const status =
        x.status === "completed" || x.status === "in_progress"
          ? x.status
          : "pending";
      return [{ content: x.content, status, priority: TODO_PRIORITY }];
    });
    this.emit(
      entries.length
        ? { type: "plan", planId: TODO_PLAN_ID, entries }
        : { type: "plan_removed", planId: TODO_PLAN_ID },
    );
  }

  private onUser(m: SDKUserMessage): void {
    const content = (m.message as { content?: unknown }).content;
    if (!Array.isArray(content)) return;
    for (const raw of content) {
      const b = raw as {
        type?: string;
        tool_use_id?: string;
        content?: unknown;
        is_error?: boolean;
      };
      if (b.type !== "tool_result" || !b.tool_use_id) continue;
      const planTool = this.planTools.get(b.tool_use_id);
      if (planTool) {
        this.planTools.delete(b.tool_use_id);
        if (
          !b.is_error &&
          this.taskList.apply({
            name: planTool.name,
            input: planTool.input,
            text: resultText(b.content),
            structured: content.length === 1 ? m.tool_use_result : undefined,
          })
        ) {
          const entries = this.taskList.entries();
          this.emit(
            entries.length
              ? { type: "plan", planId: TODO_PLAN_ID, entries }
              : { type: "plan_removed", planId: TODO_PLAN_ID },
          );
        }
        if (
          planTool.name === "ExitPlanMode" &&
          this.approvedPlan === b.tool_use_id &&
          !b.is_error
        )
          void this.afterPlan();
        continue;
      }
      const tool = this.open.get(b.tool_use_id);
      if (!tool) continue;
      this.open.delete(b.tool_use_id);
      // The result has the whole output: stop reading it.
      this.polls.get(b.tool_use_id)?.stop();
      this.polls.delete(b.tool_use_id);
      const output = toolOutput(
        tool.name,
        tool.input,
        {
          content: b.content,
          isError: b.is_error === true,
          // One message carries one call's structured result.
          structured: content.length === 1 ? m.tool_use_result : undefined,
        },
        this.setup.cwd,
      );
      this.emitAs(tool.agent, {
        type: "tool_end",
        toolCallId: b.tool_use_id,
        status: b.is_error ? "failed" : "completed",
        output,
      });
    }
  }

  private onSystem(m: SystemMessage): void {
    switch (m.subtype) {
      case "session_state_changed": {
        this.sessionState = m.state as typeof this.sessionState;
        const turn = this.turn;
        if (m.state === "idle") {
          if (turn?.held) this.endTurn(turn, turn.held);
          else if (this.ownRun) this.endOwnRun();
        } else if (!turn && !this.ownRun) {
          // Working with no prompt open: a turn of Claude Code's own.
          this.ownRun = true;
          this.emit({ type: "own_turn", state: "running" });
        }
        return;
      }
      case "init":
        if (Array.isArray(m.terminal_slash_commands))
          this.terminalCommands = m.terminal_slash_commands as string[];
        if (typeof m.model === "string") this.noteModel(m.model);
        return;
      case "status": {
        const mode = m.permissionMode as PermissionMode | undefined;
        if (mode === "plan" && this.agentMode !== "plan") {
          // Claude entered plan mode itself (EnterPlanMode).
          this.agentMode = "plan";
          this.host.configChanged();
        }
        if (m.status === "compacting" && !this.compaction) {
          this.compaction = m.uuid;
          this.compactSummary = undefined;
          this.compacted = undefined;
          this.emit({
            type: "compaction",
            compactionId: m.uuid,
            status: "in_progress",
          });
        } else if (m.compact_result === "failed" && this.compaction) {
          this.emit({
            type: "compaction",
            compactionId: this.compaction,
            status: "failed",
            ...(typeof m.compact_error === "string"
              ? { error: m.compact_error }
              : {}),
          });
          this.compaction = undefined;
        }
        return;
      }
      case "compact_boundary": {
        const id = this.compaction ?? m.uuid;
        const summary = this.compactSummary;
        this.compaction = undefined;
        this.compactSummary = undefined;
        this.compacted = id;
        this.emit({
          type: "compaction",
          compactionId: id,
          status: "completed",
          ...(summary ? { summary } : {}),
        });
        return;
      }
      case "task_started": {
        const toolUseId = m.tool_use_id as string | undefined;
        const taskId = m.task_id as string;
        const description = (m.description as string | undefined) ?? "";
        if (toolUseId && (m.task_type === "local_agent" || m.subagent_type)) {
          this.agents.set(taskId, toolUseId);
          this.emit({
            type: "subagent",
            subagentId: toolUseId,
            ...(description ? { title: description } : {}),
            ...(typeof m.subagent_type === "string"
              ? { description: m.subagent_type }
              : {}),
            state: "running",
          });
        } else if (
          m.task_type === "local_bash" &&
          m.is_backgrounded === false &&
          toolUseId &&
          this.open.has(toolUseId)
        ) {
          // A foreground command that has run a few seconds: its call
          // shows its output as it comes (`shell-output.ts`).
          this.tasks.set(taskId, {
            description,
            type: m.task_type,
            background: false,
            toolUseId,
          });
          this.followOutput(taskId, toolUseId);
        } else {
          this.tasks.set(taskId, {
            description,
            ...(typeof m.task_type === "string" ? { type: m.task_type } : {}),
            background: true,
          });
          this.backgroundNotice(taskId);
        }
        return;
      }
      case "task_updated": {
        const patch = m.patch as { is_backgrounded?: boolean } | undefined;
        const task = this.tasks.get(m.task_id as string);
        // A foreground command sent to the background (Claude Code's
        // `backgroundTasks()`): its call ends with a placeholder now.
        if (patch?.is_backgrounded && task && !task.background) {
          task.background = true;
          if (task.toolUseId) {
            this.polls.get(task.toolUseId)?.stop();
            this.polls.delete(task.toolUseId);
          }
          this.backgroundNotice(m.task_id as string);
        }
        return;
      }
      case "task_progress": {
        const toolUseId = m.tool_use_id as string | undefined;
        const last = (m.summary ?? m.last_tool_name) as string | undefined;
        if (toolUseId && last && this.open.has(toolUseId))
          this.emit({
            type: "tool_progress",
            toolCallId: toolUseId,
            message: last,
          });
        return;
      }
      case "task_notification": {
        const taskId = m.task_id as string;
        const status = m.status as "completed" | "failed" | "stopped";
        const agent = this.agents.get(taskId);
        if (agent) {
          this.agents.delete(taskId);
          this.emit({
            type: "subagent",
            subagentId: agent,
            state: "idle",
            stopReason:
              status === "completed"
                ? "end_turn"
                : status === "stopped"
                  ? "cancelled"
                  : "error",
            ...(status === "failed" && typeof m.summary === "string"
              ? { error: m.summary }
              : {}),
          });
          return;
        }
        const task = this.tasks.get(taskId);
        this.tasks.delete(taskId);
        if (task && !task.background) {
          // A foreground command: its call's result says how it ended.
          if (task.toolUseId) {
            this.polls.get(task.toolUseId)?.stop();
            this.polls.delete(task.toolUseId);
          }
          return;
        }
        const summary =
          typeof m.summary === "string" && m.summary ? m.summary : undefined;
        const notice = (output?: string): LeashEvent => ({
          type: "notice",
          severity: status === "failed" ? "warning" : "info",
          title: `Background task ${status}: ${task?.description || taskId}`,
          ...(summary || output
            ? {
                description: [summary, output].filter(Boolean).join("\n\n"),
              }
            : {}),
          meta: { taskId },
        });
        const q = this.query;
        if (task?.type === "local_bash" && q?.getTaskOutput) {
          // What the command printed: Claude Code keeps a background
          // command's output after it ends, the end of it readable once
          // more (`get_task_output`).
          q.getTaskOutput(taskId).then(
            (r) => this.emit(notice(outputBlock(r))),
            () => this.emit(notice()),
          );
          return;
        }
        this.emit(notice());
        return;
      }
      case "api_retry": {
        const limit = m.usage_limit as
          | { rate_limit_type?: string; resets_at?: number }
          | undefined;
        if (limit && this.turn)
          this.turn.limited = {
            status: "rejected",
            ...(limit.rate_limit_type
              ? {
                  rateLimitType:
                    limit.rate_limit_type as SDKRateLimitInfo["rateLimitType"],
                }
              : {}),
            resetsAt: limit.resets_at,
          };
        this.emit({
          type: "notice",
          severity: "warning",
          title: `Retrying a request (${m.attempt} of ${m.max_retries})`,
          ...(typeof m.error === "string" ? { description: m.error } : {}),
          meta: { category: "api_retry" },
        });
        return;
      }
      case "permission_denied":
        // A denial nobody was asked about (Auto-review's classifier, a
        // rule): the call's own result says it failed, this says why.
        this.emit({
          type: "notice",
          severity: "warning",
          title: `${m.tool_name as string} was blocked`,
          ...(typeof m.decision_reason === "string"
            ? { description: m.decision_reason }
            : typeof m.message === "string"
              ? { description: m.message }
              : {}),
          meta: {
            category: "permission_denied",
            ...(m.decision_reason_type
              ? { reasonType: m.decision_reason_type }
              : {}),
          },
        });
        return;
      case "notification":
        this.emit({
          type: "notice",
          severity: "info",
          title: m.text as string,
          meta: { category: "notification" },
        });
        return;
      case "informational":
        this.emit({
          type: "notice",
          severity: m.level === "warning" ? "warning" : "info",
          title: m.content as string,
          meta: { category: "informational" },
        });
        return;
      case "local_command_output":
        // What a slash command such as /context printed: a reply.
        if (typeof m.content === "string" && m.content)
          this.emit({ type: "text", messageId: m.uuid, text: m.content });
        return;
      case "commands_changed":
        if (Array.isArray(m.commands)) {
          this.commands = offeredCommands(
            m.commands as SdkSlashCommand[],
            this.terminalCommands,
          );
          this.emit({ type: "commands", commands: this.commands });
        }
        return;
      default:
        return;
    }
  }

  /**
   * For the main agent's model: its name in the catalog, who serves it and
   * the effort the turn ran at. A sub-agent's model gets none of it.
   */
  private answeredBy(model: string): {
    modelName?: string;
    provider?: string;
    effort?: string;
  } {
    if (this.effective !== undefined && model !== this.effective) return {};
    // Not "Default": that names the pick, not the model it stood for.
    const row = this.catalog.find(
      (c) => c.id !== DEFAULT_MODEL && (c.resolved === model || c.id === model),
    );
    return {
      ...(row ? { modelName: row.name } : {}),
      provider: this.engine.apiProvider(),
      ...(this.turnEffort ? { effort: this.turnEffort } : {}),
    };
  }

  private onRateLimit(info: SDKRateLimitInfo): void {
    this.lastLimit = info;
    if (info.status === "rejected" && this.turn) this.turn.limited = info;
    void this.engine.limits.noteRateLimit(info);
  }

  private onResult(r: SDKResultMessage): void {
    const turn = this.turn;
    // A summary after this is no longer the last boundary's.
    this.compacted = undefined;
    // Denials the result lists that no earlier one did: counted once each,
    // whether the list is per run or for the whole query.
    this.denials ??= 0;
    for (const d of r.permission_denials ?? [])
      if (!this.denied.has(d.tool_use_id)) {
        this.denied.add(d.tool_use_id);
        this.denials++;
      }
    // Cost, per model usage and the context gauge (estimates, from the
    // query's cumulative figures: `claude-config.md` §1).
    this.queryCost = r.total_cost_usd;
    this.emit({
      type: "cost",
      amount: this.costBase + r.total_cost_usd,
      currency: "USD",
      meta: { estimated: true, source: "claude:result.total_cost_usd" },
    });
    // Claude Code 2.1.309 adds the turn's own figures
    // (`model_usage_since_last_result`, not in the SDK's types); without
    // them, the turn is the difference between two cumulative results.
    const since = (
      r as { model_usage_since_last_result?: Record<string, ModelUsage> }
    ).model_usage_since_last_result;
    for (const [model, total] of Object.entries(r.modelUsage ?? {})) {
      if (total.contextWindow)
        this.contextWindows.set(model, total.contextWindow);
      const prev = this.modelTotals.get(model);
      this.modelTotals.set(model, total);
      const own = since?.[model];
      if (since && !own) continue;
      const fresh = !prev || total.inputTokens < prev.inputTokens;
      const d = (k: keyof ModelUsage): number => {
        if (own) return (own[k] as number | undefined) ?? 0;
        const now = (total[k] as number | undefined) ?? 0;
        const before = fresh ? 0 : ((prev?.[k] as number | undefined) ?? 0);
        return Math.max(0, now - before);
      };
      const input = d("inputTokens");
      const output = d("outputTokens");
      const cost = d("costUSD");
      if (!input && !output && !cost) continue;
      const basis = (total as { costBasis?: string }).costBasis;
      const cacheRead = d("cacheReadInputTokens");
      const cacheWrite = d("cacheCreationInputTokens");
      this.emit({
        type: "usage",
        usage: {
          model,
          // ACP's input counts the cached tokens too; Claude's doesn't.
          inputTokens: input + cacheRead + cacheWrite,
          outputTokens: output,
          cacheReadTokens: cacheRead,
          cacheWriteTokens: cacheWrite,
          ...(total.thinkingTokens !== undefined
            ? { reasoningTokens: d("thinkingTokens") }
            : {}),
          billing: {
            kind: "estimated_usd",
            value: cost,
            ...(basis ? { basis } : {}),
          },
          scope: "turn",
          source: "claude:result.modelUsage",
          ...this.answeredBy(model),
        },
      });
    }
    if (this.lastCall) {
      const size = this.contextWindows.get(this.lastCall.model);
      if (size) this.emit({ type: "context", used: this.lastCall.used, size });
    }
    if (!turn) return;
    // A run of Claude Code's own can end while the prompt still waits behind
    // it, and isn't how the prompt's turn ended.
    if (!turn.cancelled && !answers(r, turn.messageId)) {
      turn.errorKind = undefined;
      return;
    }
    // A `result` isn't the end of the turn by itself: Claude Code can carry
    // on after one (a reminder it injects, background agents it waits on),
    // and only its `idle` state says it's done (`SDKSessionStateChangedMessage`
    // in `sdk.d.ts`: "authoritative turn-over signal"). Ending the turn here
    // while it still runs would leave the rest of its work streaming into a
    // chat that thinks it's finished. So unless it's idle already, hold the
    // result's ending until it is; a later `result` replaces it. A CLI that
    // sends no states ends the turn here, as does a cancel.
    const end = this.turnEnd(r, turn);
    if (
      this.sessionState === undefined ||
      this.sessionState === "idle" ||
      turn.cancelled
    )
      this.endTurn(turn, end);
    else turn.held = end;
  }

  private endTurn(turn: Turn, end: TurnEnd): void {
    const report = this.takeReport();
    turn.finish(report ? { ...end, report } : end);
    this.closeOrphans();
  }

  private endOwnRun(): void {
    this.ownRun = false;
    this.closeOrphans();
    const report = this.takeReport();
    this.emit({
      type: "own_turn",
      state: "idle",
      ...(report ? { report } : {}),
    });
  }

  /** The ending turn's report: its denials, when a result counted them. */
  private takeReport(): TurnReport | undefined {
    const n = this.denials;
    this.denials = undefined;
    return n === undefined ? undefined : { permissionDenials: n };
  }

  /** How the turn ended, from its result (rules quoted in `resultEnd`). */
  private turnEnd(r: SDKResultMessage, turn: Turn): TurnEnd {
    if (turn.cancelled) return { stopReason: "cancelled" };
    return resultEnd(
      r,
      turn.errorKind,
      turn.limited ??
        (turn.errorKind === "rate_limit" ? this.lastLimit : undefined),
    );
  }

  /** The start notice of a task in the background. */
  private backgroundNotice(taskId: string): void {
    const task = this.tasks.get(taskId);
    this.emit({
      type: "notice",
      severity: "info",
      title: `Running in the background: ${task?.description || taskId}`,
      meta: { taskId, ...(task?.type ? { taskType: task.type } : {}) },
    });
  }

  /** Streams a foreground command's output into its call as it comes. */
  private followOutput(taskId: string, toolUseId: string): void {
    const q = this.query;
    const tool = this.open.get(toolUseId);
    if (!q?.getTaskOutput || !tool || !isShellTool(tool.name)) return;
    const read = q.getTaskOutput.bind(q);
    this.polls.get(toolUseId)?.stop();
    this.polls.set(
      toolUseId,
      new TaskOutputPoll(
        () => read(taskId),
        (text) => {
          if (this.open.has(toolUseId))
            this.emitAs(tool.agent, {
              type: "tool_output",
              toolCallId: toolUseId,
              text,
            });
        },
        this.engine.taskOutputPollMs,
      ),
    );
  }

  private stopPolls(): void {
    for (const p of this.polls.values()) p.stop();
    this.polls.clear();
  }

  /** Calls the result left open (the SDK never finished them): close them. */
  private closeOrphans(): void {
    // acp-core closes still-open calls as failed/cancelled at the turn's
    // end; only forget them here.
    this.stopPolls();
    this.open.clear();
    this.blocks.clear();
  }
}

/**
 * A background command's output, for its end notice: the end Claude Code
 * keeps (8 KiB, marked when cut), as a code block whose fence its text
 * can't close.
 */
export function outputBlock(r: TaskOutputRead): string | undefined {
  const text = r.output.trimEnd();
  if (!text) return undefined;
  const longest = Math.max(
    2,
    ...[...text.matchAll(/`+/g)].map((m) => m[0].length),
  );
  const fence = "`".repeat(longest + 1);
  return `${fence}\n${r.truncated ? "…\n" : ""}${text}\n${fence}`;
}

/**
 * Whether `r` is the result of the turn that answered `messageId`: the result
 * names every message it answered. One of Claude Code's own run names none,
 * and says what started it (`origin`); a CLI that says neither has no runs to
 * tell apart.
 */
function answers(r: SDKResultMessage, messageId: string): boolean {
  const last = r.user_message_uuid;
  const named: string[] = r.user_message_uuids ?? (last ? [last] : []);
  if (named.length) return named.includes(messageId);
  return !r.origin || r.origin.kind === "human";
}

/**
 * The turn's end from Claude Code's result, following the rules
 * `claude-agent-acp` 0.118.1 found (`result-end.js`): a refusal is
 * `refusal`; an error result fails the turn, except a `success` whose only
 * error is auto mode refusing calls it couldn't check (Claude Code
 * 2.1.337: `terminal_reason: completed`, an `auto_mode_unchecked`
 * denial); `max_tokens` is `max_tokens`; the turn and budget caps are
 * `max_turn_requests`. A usage limit carries the error data AI Leash (and
 * other ACP clients) read: `{errorKind: "rate_limit", rateLimit:
 * {rateLimitType, resetsAt}}`, as Copilot's adapter sends it.
 */
export function resultEnd(
  r: SDKResultMessage,
  errorKind: string | undefined,
  limit: SDKRateLimitInfo | undefined,
): TurnEnd {
  if (r.stop_reason === "refusal") return { stopReason: "refusal" };
  const failed =
    r.is_error &&
    !(
      r.subtype === "success" &&
      (r as { terminal_reason?: string }).terminal_reason === "completed" &&
      r.permission_denials.some(
        (d) =>
          (d as { auto_mode_unchecked?: unknown }).auto_mode_unchecked !==
          undefined,
      )
    );
  if (failed) {
    const text =
      r.subtype === "success" ? r.result : (r.errors ?? []).join("\n");
    const limited = errorKind === "rate_limit" || limit?.status === "rejected";
    const login =
      errorKind === "authentication_failed" || isLoginText(text ?? "");
    const message = login
      ? `${NOT_SIGNED_IN}${text ? ` (Claude Code: ${text.trim()})` : ""}`
      : r.subtype === "error_max_budget_usd"
        ? `Reached the spending cap (--max-budget-usd)${text ? `: ${text}` : ""}`
        : text?.trim() || "Claude Code failed";
    if (limited) {
      const rateLimit = {
        ...(limit?.rateLimitType ? { rateLimitType: limit.rateLimitType } : {}),
        ...(limit?.resetsAt !== undefined ? { resetsAt: limit.resetsAt } : {}),
      };
      return {
        stopReason: "error",
        message,
        data: {
          errorKind: "rate_limit",
          ...(Object.keys(rateLimit).length ? { rateLimit } : {}),
        },
      };
    }
    return { stopReason: "error", message };
  }
  if (r.stop_reason === "max_tokens") return { stopReason: "max_tokens" };
  if (r.subtype !== "success" && r.subtype !== "error_during_execution")
    return { stopReason: "max_turn_requests" };
  return { stopReason: "end_turn" };
}

/** The model of the transcript's last root assistant message. */
function lastModel(messages: readonly unknown[]): string | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i] as {
      type?: string;
      parent_tool_use_id?: string | null;
      message?: { model?: string };
    };
    const model = m.message?.model;
    if (
      m.type === "assistant" &&
      !m.parent_tool_use_id &&
      model &&
      model !== "<synthetic>"
    )
      return model;
  }
  return undefined;
}

/** Why a query couldn't start, in words the user can act on. */
function startError(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  if (isLoginText(text)) return `${NOT_SIGNED_IN} (Claude Code: ${text})`;
  return `Claude Code didn't start: ${text}`;
}

function blockId(
  apiId: string,
  type: string,
  list: (StreamBlock | undefined)[],
): string {
  const n = list.filter((b) => b && b.type === type).length;
  return n ? `${apiId}-${type === "thinking" ? "t" : ""}${n}` : apiId;
}

/** Tokens in the context window after a call (what the next call re-reads). */
/**
 * One API call's measured usage, from its stream (`message_start` and the
 * last `message_delta`), in ACP's terms: input counts the cached tokens
 * too. No cost: Claude Code prices only per result (`modelUsage`).
 */
export function callUsage(
  call: { model: string; usage: Usage },
  agent: string,
): ModelCallUsage {
  const u = call.usage;
  const cacheRead = u.cache_read_input_tokens;
  const cacheWrite = u.cache_creation_input_tokens;
  return {
    model: call.model,
    inputTokens: (u.input_tokens ?? 0) + (cacheRead ?? 0) + (cacheWrite ?? 0),
    outputTokens: u.output_tokens ?? 0,
    ...(cacheRead !== undefined ? { cacheReadTokens: cacheRead } : {}),
    ...(cacheWrite !== undefined ? { cacheWriteTokens: cacheWrite } : {}),
    ...(agent ? { subagentId: agent } : {}),
    scope: "call",
    source: "claude:stream_event",
  };
}

function contextUsed(u: Usage): number {
  return (
    (u.input_tokens ?? 0) +
    (u.cache_creation_input_tokens ?? 0) +
    (u.cache_read_input_tokens ?? 0) +
    (u.output_tokens ?? 0)
  );
}

/** The answer, or undefined when Claude Code gave up on the question first. */
async function untilAborted<T>(
  answer: Promise<T>,
  signal: AbortSignal,
): Promise<T | undefined> {
  if (signal.aborted) return undefined;
  return Promise.race([
    answer,
    new Promise<undefined>((r) =>
      signal.addEventListener("abort", () => r(undefined), { once: true }),
    ),
  ]);
}

/**
 * A prompt as Claude content, the way `claude-agent-acp` builds it
 * (`prompt-to-claude.js`): files as `[@name](file://…)` links, embedded
 * text as a link plus a `<context ref>` block after the prompt, images as
 * base64 blocks.
 */
export function toContent(parts: PromptPart[]): unknown[] {
  const content: unknown[] = [];
  const context: unknown[] = [];
  for (const p of parts) {
    if (p.type === "text") content.push({ type: "text", text: p.text });
    else if (p.type === "file") {
      const name = p.name ?? p.path.split("/").pop() ?? p.path;
      content.push({ type: "text", text: `[@${name}](file://${p.path})` });
    } else if (p.type === "embedded") {
      content.push({ type: "text", text: link(p.uri) });
      context.push({
        type: "text",
        text: `\n<context ref="${p.uri}">\n${p.text}\n</context>`,
      });
    } else if (p.type === "image")
      content.push({
        type: "image",
        source: { type: "base64", data: p.data, media_type: p.mimeType },
      });
  }
  return [...content, ...context];
}

function link(uri: string): string {
  if (!uri.startsWith("file://")) return uri;
  const name = uri.slice("file://".length).split("/").pop() || uri;
  return `[@${name}](${uri})`;
}

function mcpServers(
  specs: McpServerSpec[],
): Record<string, McpServerConfig> | undefined {
  if (!specs.length) return undefined;
  const out: Record<string, McpServerConfig> = {};
  for (const s of specs)
    out[s.name] =
      s.type === "stdio"
        ? { type: "stdio", command: s.command, args: s.args, env: s.env }
        : { type: "http", url: s.url, headers: s.headers };
  return out;
}

/** The stream events the engine reads (`BetaRawMessageStreamEvent`, trimmed). */
interface StreamEvent {
  type: string;
  index?: number;
  message?: { id?: string; model?: string; usage?: Usage };
  /** `message_delta`: the message's usage so far (output tokens grow). */
  usage?: Usage;
  content_block?: { type?: string };
  delta?: { type?: string; text?: string; thinking?: string };
}

interface ContentBlock {
  type: string;
  text?: string;
  thinking?: string;
  id?: string;
  name?: string;
  input?: unknown;
}

interface Usage {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
}

/** `system` messages, read by subtype (the union is wide and partly untyped). */
type SystemMessage = { type: "system"; subtype: string; uuid: string } & Record<
  string,
  unknown
>;

/**
 * A `ToolSearch` that only loads plan tools (Claude Code defers the task
 * tools): part of the to-do list, not a step of the work.
 */
function loadsPlanTools(name: string, input: unknown): boolean {
  if (name !== "ToolSearch") return false;
  const query = (input as { query?: unknown } | undefined)?.query;
  if (typeof query !== "string" || !query.startsWith("select:")) return false;
  const names = query.slice("select:".length).split(",");
  return names.every((n) => PLAN_TOOLS.has(n.trim()));
}
