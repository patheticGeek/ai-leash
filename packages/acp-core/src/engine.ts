import type { PermissionLevel } from "./permission-levels.js";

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
  /** Release the SDK (called when the process shuts down). */
  dispose?(): Promise<void>;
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
}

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
  close(): Promise<void>;
}

export type StopReason =
  | "end_turn"
  | "max_tokens"
  | "max_turn_requests"
  | "refusal"
  | "cancelled";

export type TurnEnd =
  | { stopReason: StopReason }
  | { stopReason: "error"; message: string };

/** A prompt, already reduced from ACP content blocks. */
export type PromptPart =
  | { type: "text"; text: string }
  /** A file the user referenced (ACP `resource_link` with a `file:` URI). */
  | { type: "file"; path: string; name?: string }
  /** Text the client embedded (ACP `resource` with text contents). */
  | { type: "embedded"; uri: string; text: string };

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
  /** Where the record came from, e.g. `copilot:assistant.usage`. */
  source: string;
}

export type BillingUnit = {
  /** GitHub Copilot: premium requests this call counted as (the multiplier). */
  kind: "premium_request_multiplier";
  value: number;
};

/**
 * Everything an engine reports. acp-core maps these to ACP session updates
 * for the negotiated protocol version, always with a `messageId` on message
 * chunks and the engine's real tool titles.
 */
export type LeashEvent =
  /** The prompt is in the conversation, as this user message. */
  | { type: "user_message"; messageId: string }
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
  /** How full the context window is. */
  | { type: "context"; used: number; size: number }
  /** A status line: never part of the reply. */
  | {
      type: "notice";
      severity: "info" | "warning" | "error";
      title: string;
      description?: string;
    };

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
