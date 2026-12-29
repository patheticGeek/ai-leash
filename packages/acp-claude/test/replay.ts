import { readFileSync } from "node:fs";
import * as acp1 from "@agentclientprotocol/sdk";
import * as acp2 from "@agentclientprotocol/sdk/experimental/v2/unstable";
import { createAgent } from "@ai-leash/acp-core";
import type {
  GetSessionMessagesOptions,
  HookInput,
  ModelInfo,
  Options,
  PermissionMode,
  PermissionResult,
  SDKControlInitializeResponse,
  SDKMessage,
  SDKSessionInfo,
  SDKUserMessage,
  SessionMessage,
  SlashCommand,
} from "@anthropic-ai/claude-agent-sdk";
import {
  ClaudeEngine,
  type ClaudeQuery,
  type ClaudeSdk,
} from "../src/engine.js";
import { type ClaudeSettings, DEFAULT_SETTINGS } from "../src/settings.js";
import type { TaskOutputRead } from "../src/shell-output.js";

/**
 * One recorded SDK message, or a marker: `@canUseTool` where the SDK called
 * `canUseTool` (with its recorded tool, input and options), `@hook` where
 * Claude Code ran a hook the engine registered (its event and input),
 * `@interrupt` where the probe called `interrupt()`, `@throw` where the
 * iterator threw, `@wait` where time passed (ms).
 */
export type FixtureEntry =
  | (Record<string, unknown> & { type: string })
  | {
      "@canUseTool": {
        tool: string;
        input: Record<string, unknown>;
        options: Record<string, unknown>;
      };
    }
  | { "@hook": Record<string, unknown> & { hook_event_name: string } }
  | { "@interrupt": true }
  | { "@throw": string }
  | { "@wait": number };

export interface Fixture {
  source: string;
  notes: string;
  turns: FixtureEntry[][];
  /** Recorded `get_task_output` reads, per task id, in order. */
  taskOutput?: Record<string, TaskOutputRead[]>;
}

export function loadFixture(name: string): Fixture {
  return JSON.parse(
    readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8"),
  ) as Fixture;
}

/** The recorded `supportedModels()` catalog. */
export function loadModels(): ModelInfo[] {
  return JSON.parse(
    readFileSync(new URL("./fixtures/models.json", import.meta.url), "utf8"),
  ).models as ModelInfo[];
}

/** The SDK messages of a fixture, without markers. */
export function sdkMessages(f: Fixture): Record<string, unknown>[] {
  return f.turns.flat().filter((e) => "type" in e) as Record<string, unknown>[];
}

/** The commands a recorded init would list (the trimmed set). */
export const COMMANDS: SlashCommand[] = [
  {
    name: "compact",
    description: "Compact the conversation",
    argumentHint: "<instructions>",
    builtin: true,
  } as SlashCommand,
  {
    name: "context",
    description: "Show context usage",
    argumentHint: "",
    builtin: true,
  } as SlashCommand,
  {
    name: "clear",
    description: "Clear the conversation",
    argumentHint: "",
    builtin: true,
  } as SlashCommand,
  {
    name: "doctor",
    description: "Check the install",
    argumentHint: "",
    builtin: true,
  } as SlashCommand,
  {
    name: "review",
    description: "Review a pull request",
    argumentHint: "",
  } as SlashCommand,
];

/**
 * Stands in for the SDK's `Query`: each user message read from the prompt
 * stream replays the next recorded turn, calling `canUseTool` at each
 * `@canUseTool` and waiting for the answer.
 */
export class ReplayQuery implements ClaudeQuery {
  readonly sent: SDKUserMessage[] = [];
  /** What our `canUseTool` returned, in order. */
  readonly decisions: (PermissionResult | "aborted")[] = [];
  readonly modes: PermissionMode[] = [];
  readonly models: (string | undefined)[] = [];
  readonly flags: unknown[] = [];
  interrupts = 0;
  closed = false;
  private interruptNow!: () => void;
  private interrupted: Promise<void>;
  private abort = new AbortController();
  /** What `initializationResult` reports (tests may change it). */
  init: SDKControlInitializeResponse;

  constructor(
    private readonly sdk: ReplaySdk,
    private readonly prompt: AsyncIterable<SDKUserMessage>,
    readonly options: Options,
  ) {
    this.interrupted = this.fresh();
    this.init = {
      commands: sdk.commands,
      agents: [],
      output_style: "default",
      available_output_styles: ["default"],
      models: sdk.models,
      account: {},
      current_permission_mode: options.permissionMode,
    } as unknown as SDKControlInitializeResponse;
  }

  private fresh(): Promise<void> {
    return new Promise((r) => {
      this.interruptNow = r;
    });
  }

  async *[Symbol.asyncIterator](): AsyncIterator<SDKMessage> {
    yield* this.turns();
    // A real Claude Code takes a moment to exit once its input closes.
    if (this.sdk.shutdownMs)
      await new Promise((r) => setTimeout(r, this.sdk.shutdownMs));
  }

  private async *turns(): AsyncGenerator<SDKMessage> {
    for await (const m of this.prompt) {
      this.sent.push(m);
      if (this.sdk.synthetic.length) {
        const turn = this.sdk.synthetic.shift() as FixtureEntry[];
        yield* this.replay(turn);
        continue;
      }
      const turn = this.sdk.turns[this.sdk.next++];
      if (!turn) throw new Error("fixture has no more turns");
      yield* this.replay(turn);
    }
  }

  private async *replay(turn: FixtureEntry[]): AsyncGenerator<SDKMessage> {
    for (const entry of turn) {
      const e = entry as Record<string, unknown>;
      await new Promise((r) => setTimeout(r, 0));
      if ("@interrupt" in e) {
        await this.interrupted;
        this.interrupted = this.fresh();
        continue;
      }
      if ("@throw" in e) throw new Error(String(e["@throw"]));
      if ("@wait" in e) {
        await new Promise((r) => setTimeout(r, Number(e["@wait"])));
        continue;
      }
      if ("@hook" in e) {
        const input = e["@hook"] as HookInput;
        const matchers = this.options.hooks?.[input.hook_event_name] ?? [];
        for (const m of matchers)
          for (const hook of m.hooks)
            await hook(input, undefined, { signal: this.abort.signal });
        continue;
      }
      if ("@canUseTool" in e) {
        const c = e["@canUseTool"] as {
          tool: string;
          input: Record<string, unknown>;
          options: Record<string, unknown>;
        };
        const can = this.options.canUseTool;
        if (!can) throw new Error("engine must pass canUseTool");
        const answer = can(c.tool, c.input, {
          ...(c.options as object),
          signal: this.abort.signal,
        } as Parameters<NonNullable<Options["canUseTool"]>>[2]);
        this.decisions.push(
          (await Promise.race([
            answer,
            this.interrupted.then(() => {
              this.abort.abort();
              this.abort = new AbortController();
              return "aborted" as const;
            }),
          ])) as PermissionResult | "aborted",
        );
        continue;
      }
      if (e.subtype === "task_notification") this.ended.add(String(e.task_id));
      // `@sent`: the uuid of the user message read last.
      yield JSON.parse(
        JSON.stringify(e).replaceAll("@sent", this.sent.at(-1)?.uuid ?? ""),
      ) as SDKMessage;
    }
  }

  /** Tasks whose end was replayed. */
  private readonly ended = new Set<string>();
  private readonly reads = new Map<string, number>();
  readonly outputReads: string[] = [];

  /**
   * The recorded reads of a task in order while it runs (never its last,
   * taken after the end), then its last once its end was replayed.
   */
  async getTaskOutput(taskId: string): Promise<TaskOutputRead> {
    this.outputReads.push(taskId);
    const reads = this.sdk.taskOutput[taskId];
    if (!reads?.length) throw new Error(`No task ${taskId}`);
    if (this.ended.has(taskId)) return reads[reads.length - 1];
    const i = this.reads.get(taskId) ?? 0;
    this.reads.set(taskId, i + 1);
    return reads[Math.min(i, Math.max(0, reads.length - 2))];
  }

  /** The uuids `cancelAsyncMessage` was asked to withdraw. */
  readonly withdrawals: string[] = [];

  /** Takes a message out of the queue, if it's still there (`sdk.queued`). */
  async cancelAsyncMessage(uuid: string) {
    this.withdrawals.push(uuid);
    return this.sdk.queued;
  }

  async interrupt() {
    this.interrupts++;
    this.interruptNow();
    return {};
  }

  async setPermissionMode(mode: PermissionMode) {
    this.modes.push(mode);
    if (
      mode === "bypassPermissions" &&
      !this.options.allowDangerouslySkipPermissions
    )
      throw new Error(
        "bypassPermissions needs allowDangerouslySkipPermissions",
      );
    return { mode };
  }

  async setModel(model?: string) {
    this.models.push(model);
  }

  async applyFlagSettings(s: { effortLevel?: string | null }) {
    this.flags.push(s);
  }

  async initializationResult() {
    if (this.sdk.startError) throw new Error(this.sdk.startError);
    return this.init;
  }

  close() {
    this.closed = true;
  }
}

export class ReplaySdk implements ClaudeSdk {
  readonly queries: ReplayQuery[] = [];
  models: ModelInfo[] = loadModels();
  commands: SlashCommand[] = COMMANDS;
  next = 0;
  /** Turns queued ahead of the fixture's (synthetic messages in tests). */
  synthetic: FixtureEntry[][] = [];
  /** How long a query's stream lasts after its input closes, in ms. */
  shutdownMs = 0;
  /** The message sent last still waits in Claude Code's queue. */
  queued = false;
  /** `initializationResult` throws this, when set. */
  startError?: string;
  taskOutput: Record<string, TaskOutputRead[]> = {};
  listed: SDKSessionInfo[] = [];
  /** Transcripts by session id, for `getSessionMessages`. */
  transcripts = new Map<string, SessionMessage[]>();
  readonly forks: { sessionId: string; options: unknown }[] = [];
  /** Reads transcripts instead of `transcripts` (the real SDK's, for seeds). */
  reader?: ClaudeSdk["getSessionMessages"];

  constructor(readonly turns: FixtureEntry[][]) {}

  /** The session queries (not the catalog discovery's). */
  get sessions(): ReplayQuery[] {
    return this.queries.filter((q) => q.options.persistSession !== false);
  }

  query(params: { prompt: AsyncIterable<SDKUserMessage>; options: Options }) {
    const q = new ReplayQuery(this, params.prompt, params.options);
    this.queries.push(q);
    return q;
  }

  async listSessions(options?: { dir?: string }) {
    return this.listed.filter((s) => !options?.dir || s.cwd === options.dir);
  }

  async getSessionMessages(
    sessionId: string,
    options?: GetSessionMessagesOptions,
  ) {
    if (this.reader) return this.reader(sessionId, options);
    return this.transcripts.get(sessionId) ?? [];
  }

  async forkSession(sessionId: string, options?: unknown) {
    this.forks.push({ sessionId, options });
    return { sessionId: `${sessionId}-fork` };
  }
}

type Msg = acp2.AnyMessage;

function streamPair() {
  const toAgent = new TransformStream<Msg, Msg>();
  const toClient = new TransformStream<Msg, Msg>();
  return {
    agent: { readable: toAgent.readable, writable: toClient.writable },
    client: { readable: toClient.readable, writable: toAgent.writable },
  };
}

export type Update = Record<string, unknown> & { sessionUpdate: string };
export type Answer =
  | { outcome: "selected"; optionId: string; _meta?: Record<string, unknown> }
  | { outcome: "cancelled" };

export interface Harness {
  sdk: ReplaySdk;
  engine: ClaudeEngine;
  canElicit: boolean;
  sent: { sessionId: string; update: Update }[];
  elicitations: Record<string, unknown>[];
  updates: Update[];
  permissions: Record<string, unknown>[];
  ledger: Record<string, unknown>[];
  quota: Record<string, unknown>[];
  agent: acp2.ClientConnection["agent"];
  v1?: acp1.ClientConnection["agent"];
  close(): void;
}

/**
 * The Claude engine behind the real acp-core agent, replaying `fixture`,
 * driven by an in-memory ACP client of the given protocol version.
 */
export function harness(
  fixture: Fixture,
  opts: {
    proto?: 1 | 2;
    answer?: (req: Record<string, unknown>) => Answer | Promise<Answer>;
    elicit?: (req: Record<string, unknown>) => Record<string, unknown>;
    settings?: Partial<ClaudeSettings>;
    readText?: (path: string) => string | undefined;
    env?: Record<string, string>;
  } = {},
): Harness {
  const sdk = new ReplaySdk(fixture.turns);
  sdk.taskOutput = fixture.taskOutput ?? {};
  const engine = new ClaudeEngine({
    taskOutputPollMs: 5,
    sdk,
    version: "0.0.0",
    settings: { ...DEFAULT_SETTINGS, ...opts.settings },
    env: { PATH: "/usr/bin", ...opts.env },
    which: () => "/usr/local/bin/claude",
    readText: opts.readText ?? (() => undefined),
  });
  const pair = streamPair();
  createAgent(engine).connect(pair.agent);
  const updates: Update[] = [];
  const sent: { sessionId: string; update: Update }[] = [];
  const elicitations: Record<string, unknown>[] = [];
  const permissions: Record<string, unknown>[] = [];
  const ledger: Record<string, unknown>[] = [];
  const quota: Record<string, unknown>[] = [];
  const answer = async (params: unknown) => {
    permissions.push(params as Record<string, unknown>);
    return {
      outcome: (await opts.answer?.(params as Record<string, unknown>)) ?? {
        outcome: "selected" as const,
        optionId: "allow-once",
      },
    };
  };
  const base = {
    sdk,
    engine,
    sent,
    elicitations,
    updates,
    permissions,
    ledger,
    quota,
  };
  if (opts.proto === 1) {
    const conn = acp1
      .client()
      .onNotification("session/update", ({ params }) => {
        updates.push(params.update as Update);
      })
      .onRequest("session/request_permission", ({ params }) => answer(params))
      .connect(pair.client);
    return {
      ...base,
      canElicit: false,
      agent: undefined as never,
      v1: conn.agent,
      close: () => conn.close(),
    };
  }
  let root: string | undefined;
  const conn = acp2
    .client()
    .onNotification("session/update", ({ params }) => {
      sent.push({
        sessionId: params.sessionId,
        update: params.update as Update,
      });
      root ??= params.sessionId;
      if (params.sessionId === root) updates.push(params.update as Update);
    })
    .onRequest("elicitation/create", async ({ params }) => {
      const p = params as unknown as Record<string, unknown>;
      elicitations.push(p);
      return (opts.elicit?.(p) ?? { action: "cancel" }) as never;
    })
    .onNotification(
      "_sh.pgd.ai-leash/ledger",
      (p) => p as Record<string, unknown>,
      ({ params }) => {
        ledger.push(params);
      },
    )
    .onNotification("quota/status_update", ({ params }) => {
      quota.push(params as unknown as Record<string, unknown>);
    })
    .onRequest("session/request_permission", ({ params }) => answer(params))
    .connect(pair.client);
  return {
    ...base,
    canElicit: Boolean(opts.elicit),
    agent: conn.agent,
    close: () => conn.close(),
  };
}

/** initialize + session/new over v2. */
export async function openV2(
  h: Harness,
  setup: {
    level?: string;
    systemPrompt?: string;
    ledger?: boolean;
    includes?: boolean;
    subAgents?: boolean;
    messaging?: boolean;
    fileEdits?: boolean;
    picks?: Record<string, string>;
    mcpServers?: unknown[];
    seedHistory?: unknown[];
  } = {},
): Promise<string> {
  await h.agent.request("initialize", {
    protocolVersion: 2,
    info: { name: "test", version: "0" },
    capabilities: {
      _meta: { "sh.pgd.ai-leash": { ledger: setup.ledger ?? true } },
      ...(h.canElicit ? { elicitation: { form: {} } } : {}),
    },
  });
  const picks = Object.entries(setup.picks ?? {}).map(([configId, value]) => ({
    configId,
    type: "id",
    value,
  }));
  const { sessionId } = await h.agent.request("session/new", {
    cwd: "/workspace",
    mcpServers: (setup.mcpServers ?? []) as never,
    ...(setup.systemPrompt
      ? {
          systemPrompt: {
            mode: "append",
            content: [{ type: "text", text: setup.systemPrompt }],
          },
        }
      : {}),
    ...(setup.includes ||
    setup.subAgents ||
    setup.messaging ||
    setup.fileEdits ||
    setup.seedHistory
      ? {
          _meta: {
            "sh.pgd.ai-leash": {
              ...(setup.seedHistory ? { seedHistory: setup.seedHistory } : {}),
              ...(setup.includes
                ? { systemPromptIncludes: ["projectInstructions"] }
                : {}),
              ...(setup.subAgents || setup.messaging || setup.fileEdits
                ? {
                    clientProvides: [
                      ...(setup.subAgents ? ["subAgents"] : []),
                      ...(setup.messaging ? ["messaging"] : []),
                      ...(setup.fileEdits ? ["fileEdits"] : []),
                    ],
                  }
                : {}),
            },
          },
        }
      : {}),
    ...(setup.level || picks.length
      ? {
          configOptions: [
            ...(setup.level
              ? [
                  {
                    configId: "permission-level",
                    type: "id",
                    value: setup.level,
                  },
                ]
              : []),
            ...picks,
          ],
        }
      : {}),
  } as never);
  return sessionId;
}

/** Sends a prompt over v2 and waits for the turn's idle state. */
export async function promptV2(
  h: Harness,
  sessionId: string,
  prompt: unknown[] = [{ type: "text", text: "go" }],
): Promise<{ messageId: string; turn: Update[] }> {
  const mark = h.updates.length;
  const idles = () =>
    h.updates.slice(mark).filter((u) => u.state === "idle").length;
  const res = await h.agent.request("session/prompt", {
    sessionId,
    prompt: prompt as never,
  });
  await until(() => idles() === 1);
  return { messageId: res.messageId, turn: h.updates.slice(mark) };
}

export async function until(check: () => boolean, ms = 3000): Promise<void> {
  const t0 = Date.now();
  while (!check()) {
    if (Date.now() - t0 > ms) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 5));
  }
}

/** The reply text of a turn, joined per message id. */
export function messages(turn: Update[], kind = "agent_message_chunk") {
  const out = new Map<string, string>();
  for (const u of turn)
    if (u.sessionUpdate === kind) {
      const id = u.messageId as string;
      out.set(id, (out.get(id) ?? "") + (u.content as { text: string }).text);
    }
  return out;
}
