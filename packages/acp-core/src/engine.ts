import type { PermissionLevel } from "./permission-levels.js";

/**
 * Thrown by an engine when the client asked for something it can't do (an
 * unknown model, an effort the model lacks): the client gets an
 * invalid-params error with this message. Any other error is an internal
 * error, with its message.
 */
export class InvalidParamsError extends Error {
  override readonly name = "InvalidParamsError";
}

/**
 * The contract between acp-core and a vendor engine (Copilot, Claude, …).
 * acp-core owns ACP: protocol versions, ids, message boundaries, the
 * permission option and our extension. An engine owns its SDK and turns its
 * events into `LeashEvent`s. Nothing vendor-specific crosses this line.
 */
export interface Engine {
  /** Shown to clients as the agent's `info` / `agentInfo`. */
  readonly info: { name: string; title?: string; version: string };
  /** Start a new vendor session. */
  createSession(setup: SessionSetup, host: SessionHost): Promise<EngineSession>;
  /**
   * Reattach to an existing vendor session. Engines are stateless: the
   * client owns the history, so nothing is replayed.
   */
  resumeSession?(
    sessionId: string,
    setup: SessionSetup,
    host: SessionHost,
  ): Promise<EngineSession>;
  /**
   * Sessions the vendor knows about, newest first, for ACP `session/list`.
   * `cwd` filters to sessions started in that directory.
   */
  listSessions?(filter: { cwd?: string }): Promise<SessionSummary[]>;
  /**
   * The engine's own config options (model, effort, …) a new session in
   * `cwd` would start with, for ACP `session/options`. Must not create a
   * session or touch any history: clients call it before `session/new`.
   */
  sessionOptions?(cwd: string): Promise<ConfigSelect[]>;
  /**
   * What a new session would offer if it started with `picks` (configId →
   * value), without creating one: the prospective-config preview behind
   * our extension's `config/preview`. Same no-session rule as
   * `sessionOptions`.
   */
  previewConfig?(
    cwd: string,
    picks: Record<string, string>,
  ): Promise<ConfigPreview>;
  /**
   * Experimental (our extension, `history/*`): the points a session can be
   * forked at, and forking at one. Nothing is re-run: a fork copies the
   * conversation up to the boundary.
   */
  history?: EngineHistory;
  /**
   * Whether prompts may carry images: acp-core then advertises the ACP
   * `image` prompt capability and passes `image` parts on.
   */
  readonly images?: boolean;
  /**
   * Whether the engine can turn off the vendor's own file edits for the
   * client's (`SessionSetup.clientFileEdits`): acp-core then advertises it.
   */
  readonly fileEdits?: boolean;
  /**
   * Whether the engine reports account quota (`quota` events): acp-core then
   * advertises the unstable ACP `quota` capability and sends each snapshot
   * as `quota/status_update` to v2 clients.
   */
  readonly quota?: boolean;
  /**
   * A fresh snapshot for `quota/status` (a read the engine can only do on
   * request, such as a network call); `undefined` keeps the last one.
   * Without it, `quota/status` answers the last snapshot reported.
   */
  quotaStatus?(): Promise<QuotaPool[] | undefined>;
  /**
   * Takes the listener for snapshots the engine reports on its own, apart
   * from any session (a read that finished after the session that started
   * it). acp-core calls it once per connection; the engine's sessions can
   * still report through their `quota` events.
   */
  watchQuota?(listener: (pools: QuotaPool[]) => void): void;
  /** Release the SDK (called when the process shuts down). */
  dispose?(): Promise<void>;
}

export interface SessionSummary {
  sessionId: string;
  cwd: string;
  title?: string;
  /** ISO 8601. */
  updatedAt?: string;
}

/**
 * A select config option, protocol-neutral (acp-core turns it into v1's
 * `id` or v2's `configId` shape). `meta` goes out under our namespace in
 * the option's `_meta`.
 */
export interface ConfigSelect {
  id: string;
  name: string;
  description?: string;
  /** ACP category: `model`, `thought_level`, `mode`, … */
  category?: string;
  currentValue: string;
  options: {
    value: string;
    name: string;
    description?: string;
    meta?: Record<string, unknown>;
  }[];
  meta?: Record<string, unknown>;
}

/**
 * Whether a setting exists for the prospective session. `unavailable`: the
 * vendor says it has none (a model without reasoning effort). `unknown`:
 * the vendor's catalog doesn't say, so it is only known once a real
 * session runs. Never guessed either way.
 */
export type SettingAvailability = "available" | "unavailable" | "unknown";

export interface ConfigPreview {
  /** The options the session would start with, after the picks. */
  options: ConfigSelect[];
  /** Per setting the engine knows of (by config id). */
  availability: Record<string, SettingAvailability>;
  /** Picks the engine can't apply (unknown option or value), with why. */
  rejected: { id: string; value: string; reason: string }[];
}

/** A point in a session's history a fork can start from. */
export interface HistoryBoundary {
  /** Opaque id, minted by the engine (`cp:<event id>` for Copilot). */
  cursorId: string;
  /** The user message this boundary sits before. */
  messageId?: string;
  /** A short excerpt of that message, for display. */
  excerpt: string;
}

/**
 * One turn of history to seed a new session with, vendor-neutral. Tool
 * calls are history only: they are never run again.
 */
export type HistoryEntry =
  | { role: "user"; text: string }
  | {
      role: "assistant";
      text: string;
      toolCalls?: {
        id: string;
        name: string;
        arguments?: unknown;
        result: { success: boolean; text: string };
      }[];
    };

/**
 * A shell call's title: the model's own short description of the command.
 * Never the command itself, which can be a whole script; clients have it in
 * `rawInput.command`.
 */
export function commandTitle(description: unknown): string {
  const line =
    typeof description === "string" ? description.trim().split("\n")[0] : "";
  return line || "Shell";
}

/**
 * A past call's tool name as a model API takes it. Another agent's can be
 * its call's title, such as a whole shell command, and one bad name fails
 * every request the history is in. Anthropic allows
 * `^[a-zA-Z0-9_-]{1,128}$`, OpenAI the same characters up to 64.
 */
export function historyToolName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64) || "tool";
}

export interface EngineHistory {
  /** Fork points of a session, oldest first. */
  boundaries(sessionId: string): Promise<HistoryBoundary[]>;
  /**
   * A new session with the history before `cursorId` (all of it when
   * omitted). Returns the new session's id; resume it to use it.
   */
  fork(sessionId: string, cursorId?: string): Promise<{ sessionId: string }>;
  /**
   * Whether `createSession` takes `SessionSetup.seedHistory` (our
   * extension's `seedHistory`). Omitted means yes.
   */
  readonly seeds?: boolean;
}

export interface SessionSetup {
  /** Absolute working directory (acp-core validates it). */
  cwd: string;
  /**
   * Text to append to the vendor's own system prompt, from ACP
   * `systemPrompt {mode: "append"}`. Engines must apply it on every create
   * and resume when their SDK doesn't persist it.
   */
  systemPrompt?: string;
  permissionLevel: PermissionLevel;
  /** MCP servers the client wants the agent to use (e.g. AI Leash's bridge). */
  mcpServers: McpServerSpec[];
  /**
   * The client's initial picks for the engine's own config options
   * (configId → value), from `session/new`'s `configOptions`. The
   * permission level is taken out first. Engines reject picks they can't
   * apply rather than ignoring them.
   */
  configPicks?: Record<string, string>;
  /**
   * The client says `systemPrompt` already carries the project's
   * instruction files (our extension's `systemPrompt.includes`), so the
   * engine should not load its own copy of them.
   */
  projectInstructionsInPrompt?: boolean;
  /**
   * The client gives the agent its own sub-agent tools (our extension's
   * `clientProvides: ["subAgents"]`), so the engine turns off the vendor's
   * built-in ones, and anything else that starts agents: offered both, the
   * model sometimes picks the built-in one whatever the system prompt says.
   */
  clientSubAgents?: boolean;
  /**
   * The client gives the agent its own way to message other chats
   * (`clientProvides: ["messaging"]`), so the engine turns off the vendor's
   * messaging between its own agents and sessions.
   */
  clientMessaging?: boolean;
  /**
   * The client gives the agent its own `edit_files` and `explore`
   * (`clientProvides: ["fileEdits"]`), so the engine turns off the vendor's
   * tools that change files. Only for an engine with `fileEdits`.
   */
  clientFileEdits?: boolean;
  /**
   * Experimental (our extension): history to seed a new session with
   * before its first prompt. Never re-run.
   */
  seedHistory?: HistoryEntry[];
}

export type McpServerSpec =
  | {
      type: "stdio";
      name: string;
      command: string;
      args: string[];
      env: Record<string, string>;
    }
  | {
      type: "http";
      name: string;
      url: string;
      headers: Record<string, string>;
    };

/** What an engine calls back into while a session runs. */
export interface SessionHost {
  /** Report something that happened. Order is preserved. */
  emit(event: LeashEvent): void;
  /** Ask the user. Never resolves to an approval the user didn't give. */
  requestPermission(ask: PermissionAsk): Promise<PermissionDecision>;
  /**
   * `requestPermission`, with what the user said alongside their answer
   * (`PermissionAnswer.feedback`, e.g. why a plan was rejected).
   */
  askPermission(ask: PermissionAsk): Promise<PermissionAnswer>;
  /** Ask the user to fill in a form (ACP `elicitation/create`). */
  elicit(ask: ElicitationAsk): Promise<ElicitationAnswer>;
  /**
   * The engine's config options changed on its own (a catalog refresh, a
   * model switch that drops effort): acp-core sends a full
   * `config_option_update` snapshot.
   */
  configChanged(): void;
  /**
   * The engine had to move the session to another permission level (the
   * vendor can't keep the current one, e.g. after a model switch). Only
   * ever towards asking more: acp-core records it and sends a full
   * `config_option_update` snapshot.
   */
  permissionLevelChanged(level: PermissionLevel): void;
}

/**
 * A form question. The schema is ACP's restricted JSON Schema: an object of
 * `string` (optionally `enum`/`oneOf`), `number`, `integer`, `boolean` and
 * `array` (multi-select of `enum`/`anyOf`) properties.
 */
export interface ElicitationAsk {
  message: string;
  requestedSchema: {
    type: "object";
    title?: string;
    description?: string;
    properties: Record<string, Record<string, unknown>>;
    required?: string[];
    /** Ours are listed in `extension.ts`. */
    _meta?: Record<string, unknown>;
  };
  toolCallId?: string;
}

export type ElicitationAnswer =
  | { action: "accept"; content: Record<string, unknown> }
  /** The user chose not to answer (ACP "decline"). */
  | { action: "decline" }
  /** The question was dismissed (the user, a cancelled turn, an error). */
  | { action: "cancel" };

export interface EngineSession {
  /** The session id clients use; engines reuse their vendor's id. */
  readonly sessionId: string;
  /**
   * Run a turn. The first event of every turn is `user_message`, once the
   * prompt is in the conversation; the turn's events follow through
   * `SessionHost.emit`, and the promise resolves when the turn is over.
   * acp-core holds a prompt until the session's previous turn is done.
   */
  prompt(parts: PromptPart[]): Promise<TurnEnd>;
  /** Stop the running turn; `done` then resolves with `cancelled`. */
  cancel(): Promise<void>;
  setPermissionLevel(level: PermissionLevel): Promise<void>;
  /** The engine's own config options as they are now (model, effort, …). */
  configOptions?(): ConfigSelect[];
  /**
   * The slash commands the session offers now, for setup responses (later
   * changes go out as `commands` events).
   */
  availableCommands?(): SlashCommand[];
  /**
   * Change one of the engine's own options. Throws for an unknown option
   * or value; the client then gets an invalid-params error.
   */
  setConfigOption?(id: string, value: string): Promise<void>;
  close(): Promise<void>;
}

export type StopReason =
  | "end_turn"
  | "max_tokens"
  | "max_turn_requests"
  | "refusal"
  | "cancelled";

export type TurnEnd = (
  | { stopReason: StopReason }
  | {
      stopReason: "error";
      message: string;
      /**
       * JSON-RPC error `data` for the client. A usage limit goes as
       * `{errorKind: "rate_limit", rateLimit?: {rateLimitType?, resetsAt?}}`
       * (`resetsAt` in Unix seconds), the shape ACP clients such as AI Leash
       * already read from Claude Code's adapter. On v2, acp-core sends a
       * limit as ACP's standard `-32003` (quota exceeded) error, with its
       * reset as the standard RFC 3339 `resetsAt` next to these fields.
       */
      data?: Record<string, unknown>;
    }
) & {
  /** What the turn adds up to beyond usage (see `TurnReport`). */
  report?: TurnReport;
};

/**
 * Turn figures ACP has no standard field for, sent under our namespace in
 * the idle `state_update`'s `_meta` (v2). Only what the engine knows: a
 * client counts what it can see itself (the permission requests it
 * answered no to) when a figure is missing.
 */
export interface TurnReport {
  /**
   * Tool calls the vendor refused this turn, asked about or not (a rule,
   * Auto-review's classifier, the user's no). Covers the client's own
   * refusals too, so a client uses it instead of its count, not on top.
   */
  permissionDenials?: number;
}

/** A prompt, already reduced from ACP content blocks. */
export type PromptPart =
  | { type: "text"; text: string }
  /** A file the user referenced (ACP `resource_link` with a `file:` URI). */
  | { type: "file"; path: string; name?: string }
  /** Text the client embedded (ACP `resource` with text contents). */
  | { type: "embedded"; uri: string; text: string }
  /**
   * An image (ACP `image` block, base64). Only sent by clients when the
   * engine sets `images`, since that is what acp-core advertises.
   */
  | { type: "image"; data: string; mimeType: string; uri?: string };

export type ToolKind =
  | "read"
  | "edit"
  | "delete"
  | "move"
  | "search"
  | "execute"
  | "think"
  | "fetch"
  | "switch_mode"
  | "other";

export type ToolEndStatus = "completed" | "failed" | "cancelled";

/** A tool call's result, in the order it's shown. */
export type ToolOutput =
  | { type: "text"; text: string }
  | {
      type: "diff";
      /** The files the call changed. */
      changes: { path: string; operation: "add" | "modify" | "delete" }[];
      /** A unified (git-style) patch covering the changes, when known. */
      patch?: string;
      /** Full before/after text per file, when known (v1 clients need it). */
      files?: { path: string; oldText: string | null; newText: string }[];
    };

/** Tokens and timings one model call reported. Measured, not estimated. */
export interface ModelCallUsage {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  reasoningTokens?: number;
  durationMs?: number;
  timeToFirstTokenMs?: number;
  /**
   * The vendor's billing unit for this call. Not money: kept apart from
   * ACP `usage_update.cost`, which is USD (or another currency) only.
   */
  billing?: BillingUnit;
  /**
   * AI credits the vendor charged for the call, when it says (Copilot's
   * `copilotUsage.totalNanoAiu` / 1e9). A charge, not an estimate.
   */
  aiCredits?: number;
  /** The engine's id of the sub-agent that made the call, when not the main agent. */
  subagentId?: string;
  /** What started the call, in the vendor's words (Copilot `initiator`). */
  initiator?: string;
  /** The model's display name, when the vendor gives one ("Claude Sonnet 5.5"). */
  modelName?: string;
  /**
   * Who served the model, in the vendor's words: Copilot's provider label
   * ("GitHub Copilot", or a bring-your-own-key provider's), Claude Code's
   * API provider ("Anthropic", "Amazon Bedrock", …).
   */
  provider?: string;
  /**
   * The reasoning effort the call ran at, as the vendor reports it after
   * any choice of its own ("medium"): what a default or Auto pick became.
   */
  effort?: string;
  /** The vendor's Auto routing picked the model (Copilot `isAuto`). */
  auto?: boolean;
  /** Where the record came from, e.g. `copilot:assistant.usage`. */
  source: string;
  /**
   * What the record covers: one model call (the default), or the whole turn
   * for one model, when the vendor only reports aggregates (Claude's
   * `result.modelUsage`). An engine sends one kind or the other for a
   * turn, so the turn's totals never count the same tokens twice.
   */
  scope?: "call" | "turn";
}

/** A slash command the agent offers (ACP `available_commands_update`). */
export interface SlashCommand {
  /** Without the leading `/`, no whitespace. */
  name: string;
  description: string;
  /** What to type after the name, when it takes input. */
  hint?: string;
}

/**
 * One quota pool, protocol-neutral (ACP's unstable `QuotaPool`): a limit
 * the account shares, with one meter per window it is measured over. Only
 * what the vendor reported: a value it didn't report stays out. `meta` goes
 * out under our namespace in the pool's or meter's `_meta`
 * (`QUOTA_PRIMARY_FIELD`).
 */
export interface QuotaPool {
  poolId: string;
  label?: string;
  description?: string;
  url?: string;
  state?: "available" | "exhausted" | "unavailable";
  meters: QuotaMeter[];
  meta?: Record<string, unknown>;
}

/** One measurement of a quota pool (ACP's unstable `QuotaMeter`). */
export interface QuotaMeter {
  meterId: string;
  label?: string;
  /** 0–100 (above 100 when the vendor reports usage over the limit). */
  usedPercent?: number;
  /** In `unit`. */
  used?: number;
  limit?: number;
  remaining?: number;
  /** An ISO 4217 code, or a lowercase unit (`requests`, `credits`). */
  unit?: string;
  /** ISO 8601 duration (`PT5H`, `P7D`). */
  window?: string;
  /** RFC 3339. */
  resetsAt?: string;
  status?: "ok" | "warning" | "exceeded";
  meta?: Record<string, unknown>;
}

export type BillingUnit =
  | {
      /** GitHub Copilot: premium requests this call counted as (the multiplier). */
      kind: "premium_request_multiplier";
      value: number;
    }
  | {
      /**
       * An estimate in US dollars the vendor computed (Claude's `costUSD`),
       * not an invoice. `basis` is the vendor's pricing basis (`list`).
       */
      kind: "estimated_usd";
      value: number;
      basis?: string;
    };

/**
 * Everything an engine reports. acp-core maps these to ACP session updates
 * for the negotiated protocol version, always with a `messageId` on message
 * chunks and the engine's real tool titles.
 */
export type LeashEvent =
  /** The prompt is in the conversation, as this user message. */
  | { type: "user_message"; messageId: string }
  /**
   * The agent started working with no prompt open (`running`: Claude Code
   * picking up a background task it was waiting on, say), or finished that
   * work (`idle`). A turn of the agent's own: ACP v2 gets it as `running`
   * and `idle` states, so the client can show it working. Never sent while a
   * prompt's turn is open; a prompt ends one still running first.
   */
  | { type: "own_turn"; state: "running" | "idle"; report?: TurnReport }
  /** Reply text. A new `messageId` starts a new message. */
  | { type: "text"; messageId: string; text: string }
  /** Reasoning text. */
  | { type: "thinking"; messageId: string; text: string }
  | {
      type: "tool_start";
      toolCallId: string;
      /** A human title naming what the call does ("Run `ls`", "Read a.ts"). */
      title: string;
      kind: ToolKind;
      /** The vendor's tool name. */
      name?: string;
      rawInput?: unknown;
      /** Absolute paths the call touches. */
      locations?: string[];
    }
  /** A short progress line from a running call. */
  | { type: "tool_progress"; toolCallId: string; message: string }
  /** Streamed output from a running call (a shell's stdout, …). */
  | { type: "tool_output"; toolCallId: string; text: string }
  | {
      type: "tool_end";
      toolCallId: string;
      status: ToolEndStatus;
      /** The result. Omit to show what was streamed with `tool_output`. */
      output?: ToolOutput[];
      rawOutput?: unknown;
      /** A better title, now that the call is done. */
      title?: string;
      locations?: string[];
    }
  /** One model call's measured usage. */
  | { type: "usage"; usage: ModelCallUsage }
  /**
   * What the turn was charged, when the vendor reports it per turn rather
   * than per call (Copilot's premium requests, from its session metrics):
   * a ledger record of scope `turn` with no tokens. An engine sends a unit
   * per call or per turn, never both, so totals never count it twice.
   */
  | {
      type: "charge";
      premiumRequests?: number;
      aiCredits?: number;
      source: string;
    }
  /** How full the context window is. */
  | { type: "context"; used: number; size: number }
  /**
   * The session's cumulative monetary cost so far (ACP `usage_update.cost`).
   * Money only, never a billing multiplier; engines label estimates in
   * `meta` (sent under our namespace in the cost's `_meta`).
   */
  | {
      type: "cost";
      amount: number;
      currency: string;
      meta?: Record<string, unknown>;
    }
  /** The account's quota, whole each time (ACP `quota/status_update`). */
  | { type: "quota"; pools: QuotaPool[] }
  /** The slash commands on offer changed (ACP `available_commands_update`). */
  | { type: "commands"; commands: SlashCommand[] }
  /** A status line: never part of the reply. */
  | {
      type: "notice";
      severity: "info" | "warning" | "error";
      title: string;
      description?: string;
      /** Sent under our namespace in the notice's `_meta` (e.g. the vendor's category). */
      meta?: Record<string, unknown>;
    }
  /**
   * The agent's plan, whole each time (ACP v2 `plan_update`): a to-do list
   * (`entries`, the vendor's to-do tool: Copilot `update_todo`, Claude
   * `TodoWrite`) or a plan-mode proposal (`markdown`, with where its
   * approval stands). Engines hide the tool call that carried it.
   */
  | { type: "plan"; planId: string; entries: PlanEntry[] }
  | {
      type: "plan";
      planId: string;
      markdown: string;
      /** Sent under our namespace in the plan's `_meta` (`planApproval`). */
      approval?: PlanApproval;
    }
  /** The plan is gone (ACP v2 `plan_removed`; v1 gets an empty `plan`). */
  | { type: "plan_removed"; planId: string }
  /** The conversation was (or is being) compacted. */
  | {
      type: "compaction";
      compactionId: string;
      status: "in_progress" | "completed" | "failed";
      summary?: string;
      error?: string;
    }
  /**
   * A sub-agent the turn started or that changed state. `subagentId` is the
   * engine's stable id for it; acp-core turns it into a child session.
   */
  | {
      type: "subagent";
      subagentId: string;
      title?: string;
      description?: string;
      state: "running" | "idle";
      /** With `idle`: how its work ended. */
      stopReason?: StopReason | "error";
      error?: string;
    }
  /** Something a sub-agent did, shown in its own child session. */
  | { type: "subagent_event"; subagentId: string; event: SubagentEvent };

/** What a sub-agent's child session can show. */
export type SubagentEvent = Extract<
  LeashEvent,
  {
    type:
      | "text"
      | "thinking"
      | "tool_start"
      | "tool_progress"
      | "tool_output"
      | "tool_end"
      | "notice";
  }
>;

export interface PlanEntry {
  content: string;
  status: "pending" | "in_progress" | "completed" | "cancelled";
  /**
   * Required by ACP. Neither vendor's to-do tool has one, so engines send
   * `TODO_PRIORITY` for every entry.
   */
  priority: "high" | "medium" | "low";
}

/**
 * The priority of a to-do entry whose vendor has none: `medium`, as
 * `claude-agent-acp` sends for `TodoWrite` (its `planEntries`). AI Leash
 * doesn't show priorities.
 */
export const TODO_PRIORITY: PlanEntry["priority"] = "medium";

/**
 * Where a plan-mode proposal stands: waiting on the user (the permission
 * request that asks is open), approved, or not approved (rejected or
 * dismissed).
 */
export type PlanApproval = "pending" | "approved" | "rejected";

/** A permission question, protocol-neutral. */
export interface PermissionAsk {
  /** What the agent wants to do, in words ("Write hi to out.txt"). */
  title: string;
  description?: string;
  toolCallId?: string;
  subject:
    | { type: "command"; command: string; cwd: string }
    | {
        type: "tool_call";
        title: string;
        kind: ToolKind;
        rawInput?: unknown;
        locations?: string[];
        output?: ToolOutput[];
      };
  /**
   * Offer "allow always" with this label (naming its real scope), or leave
   * it out when the engine can't remember the approval.
   */
  allowAlwaysLabel?: string;
}

export type PermissionDecision =
  | "allow_once"
  | "allow_always"
  | "reject"
  /** The client dismissed the request (e.g. the turn was cancelled). */
  | "cancelled";

/** A permission decision and what the user said with it. */
export interface PermissionAnswer {
  decision: PermissionDecision;
  /**
   * The user's own words with the answer, when the client sent any under
   * our namespace (`PERMISSION_FEEDBACK_FIELD`): what to change in a
   * rejected plan.
   */
  feedback?: string;
}
