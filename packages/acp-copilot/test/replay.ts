import { readFileSync } from "node:fs";
import * as acp1 from "@agentclientprotocol/sdk";
import * as acp2 from "@agentclientprotocol/sdk/experimental/v2/unstable";
import { createAgent } from "@ai-leash/acp-core";
import type {
  CreateSessionOptions,
  MessageOptions,
  Model,
  PermissionHandler,
  PermissionRequestResult,
  ResumeSessionOptions,
  SessionEvent,
  SessionListFilter,
  SessionMetadata,
} from "@microsoft/copilot-sdk";
import type { CommandInfo, CommandResult } from "../src/commands.js";
import type {
  CopilotClientLike,
  CopilotSessionLike,
  UsageMetrics,
} from "../src/engine.js";
import { CopilotEngine } from "../src/engine.js";
import type { PolicyEntry } from "../src/models.js";
import type { QuotaSnapshot } from "../src/quota.js";
import type { CopilotSettings } from "../src/settings.js";

/** One recorded event, or `@abort`: where the probe called `abort()`. */
export type FixtureEvent =
  | { type: string; data: Record<string, unknown>; ephemeral?: boolean }
  | { type: "@abort" };

export interface Fixture {
  source: string;
  notes: string;
  turns: FixtureEvent[][];
}

/** The recorded `listModels()` catalog, trimmed to the fields the adapter reads. */
export function loadModels(): Model[] {
  return JSON.parse(
    readFileSync(new URL("./fixtures/models.json", import.meta.url), "utf8"),
  ).models as Model[];
}

/** The recorded `rpc.commands.list` and `rpc.commands.invoke` results. */
export function loadCommands(): {
  commands: CommandInfo[];
  results: Record<string, CommandResult | { "@error": string }>;
} {
  return JSON.parse(
    readFileSync(new URL("./fixtures/commands.json", import.meta.url), "utf8"),
  );
}

/** What a session's `rpc.commands` answers (none, unless a test sets them). */
export interface CommandReplay {
  commands: CommandInfo[];
  /** By `name`, or `name:input`; `@error` is thrown. */
  commandResults: Record<string, CommandResult | { "@error": string }>;
  /** What `rpc.usage.getMetrics` returns, read by read; empty: it fails. */
  metrics?: UsageMetrics[];
  /** What `rpc.quota.get` returns. */
  quota?: Record<string, QuotaSnapshot>;
}

export function loadFixture(name: string): Fixture {
  return JSON.parse(
    readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8"),
  ) as Fixture;
}

/**
 * Stands in for a `CopilotSession`: each `send()` replays the next recorded
 * turn through the session's event handler, calling `permissions.onRequest`
 * where the recording has `permission.requested` (with the same request and
 * invocation data the SDK passed) and waiting for the answer.
 */
export class ReplaySession implements CopilotSessionLike {
  readonly sessionId = "copilot-session-1";
  readonly sent: MessageOptions[] = [];
  /** What our `onRequest` returned, in order. */
  readonly decisions: (PermissionRequestResult | "aborted")[] = [];
  /** What our question and plan handlers returned, in order. */
  readonly interactions: unknown[] = [];
  readonly modes: string[] = [];
  /** Agent modes set with `rpc.mode.set`, in order. */
  readonly agentModes: string[] = [];
  agentMode: "interactive" | "plan" | "autopilot" = "interactive";
  aborts = 0;
  private next = 0;
  private abortNow!: () => void;
  private aborted: Promise<void>;
  private readonly onEvent: (e: SessionEvent) => void;
  private readonly onRequest: PermissionHandler;
  private readonly interaction: CreateSessionOptions["interaction"];

  /** `rpc.commands.invoke` calls, in order. */
  readonly invoked: { name: string; input?: string }[] = [];

  constructor(
    private readonly turns: FixtureEvent[][],
    readonly options: CreateSessionOptions | ResumeSessionOptions,
    private readonly replayed: CommandReplay = {
      commands: [],
      commandResults: {},
    },
  ) {
    const onEvent = options.events?.onEvent;
    const onRequest = options.permissions?.onRequest;
    if (!onEvent || !onRequest) throw new Error("engine must pass handlers");
    this.onEvent = onEvent;
    this.onRequest = onRequest;
    this.interaction = options.interaction;
    this.aborted = this.freshAbort();
  }

  readonly permissionModeResult = { success: true, mode: "manual" };

  /** What `rpc.plan.readSqlTodos` returns, read by read. */
  todoReads: { id?: string; title?: string; status?: string }[][] = [];

  /** `setModel` calls, in order. */
  readonly modelCalls: { model: string; reasoningEffort?: string }[] = [];
  /** What `importConversation` got. */
  readonly imported: unknown[][] = [];
  current: { modelId?: string; reasoningEffort?: string } = {
    modelId: "auto",
  };
  policy: { ready: boolean; models: PolicyEntry[] } = {
    ready: false,
    models: [],
  };

  async setModel(model: string, options?: { reasoningEffort?: string }) {
    this.modelCalls.push({ model, ...options });
    this.current = { modelId: model, ...options };
  }

  readonly rpc = {
    permissions: {
      setMode: async ({ mode }: { mode: string }) => {
        this.modes.push(mode);
        return { success: true, mode };
      },
    },
    model: {
      getCurrent: async () => this.current,
      getSelectionPolicy: async () => this.policy,
    },
    history: {
      importConversation: async ({ events }: { events: unknown[] }) => {
        this.imported.push(events);
      },
    },
    plan: {
      // Each read returns the next list (the last one again once used up).
      readSqlTodos: async () => ({
        rows:
          (this.todoReads.length > 1
            ? this.todoReads.shift()
            : this.todoReads[0]) ?? [],
      }),
    },
    commands: {
      list: async () => ({ commands: this.replayed.commands }),
      invoke: async (p: { name: string; input?: string }) => {
        this.invoked.push(p);
        const r =
          this.replayed.commandResults[
            p.input ? `${p.name}:${p.input}` : p.name
          ];
        if (!r) throw new Error(`Unknown slash command: /${p.name}`);
        if ("@error" in r) throw new Error(r["@error"]);
        return r;
      },
    },
    usage: {
      // Each read returns the next totals (the last ones again once used up).
      getMetrics: async () => {
        const reads = this.replayed.metrics ?? [];
        const m = reads.length > 1 ? reads.shift() : reads[0];
        if (!m) throw new Error("no usage metrics");
        return m;
      },
    },
    quota: {
      get: async () => ({ snapshots: this.replayed.quota ?? {} }),
    },
    mode: {
      get: async () => this.agentMode,
      set: async ({ mode }: { mode: "interactive" | "plan" | "autopilot" }) => {
        this.agentModes.push(mode);
        this.agentMode = mode;
        return { modelChanged: false, modeApplied: true };
      },
    },
  };

  private freshAbort(): Promise<void> {
    return new Promise((r) => {
      this.abortNow = r;
    });
  }

  async send(options: MessageOptions): Promise<string> {
    this.sent.push(options);
    const turn = this.turns[this.next++];
    if (!turn) throw new Error("fixture has no more turns");
    const user = turn.find((e) => e.type === "user.message") as
      | { data: { messageId: string } }
      | undefined;
    setTimeout(() => void this.replay(turn), 0);
    return user?.data.messageId ?? `no-user-message-${this.next}`;
  }

  private async replay(turn: FixtureEvent[]): Promise<void> {
    for (const ev of turn) {
      if (ev.type === "@abort") {
        await this.aborted;
        this.aborted = this.freshAbort();
        continue;
      }
      this.onEvent(ev as SessionEvent);
      if (ev.type === "elicitation.requested" && "data" in ev) {
        // The SDK calls the handler with the request (probe-logged shape).
        const d = ev.data as Record<string, unknown>;
        const handler = this.interaction?.onElicitationRequest;
        if (handler)
          this.interactions.push(
            await this.settle(
              handler({
                requestId: d.requestId as string,
                sessionId: this.sessionId,
                message: d.message as string,
                requestedSchema: d.requestedSchema as never,
                ...(d._meta
                  ? { _meta: d._meta as Record<string, unknown> }
                  : {}),
              }),
            ),
          );
      }
      if (ev.type === "exit_plan_mode.requested" && "data" in ev) {
        const d = ev.data as Record<string, unknown>;
        const handler = this.interaction?.onExitPlanModeRequest;
        if (handler)
          this.interactions.push(
            await this.settle(
              handler(
                {
                  summary: d.summary as string,
                  ...(d.planContent
                    ? { planContent: d.planContent as string }
                    : {}),
                  actions: d.actions as string[],
                  recommendedAction: d.recommendedAction as string,
                  requestId: d.requestId as string,
                },
                { sessionId: this.sessionId },
              ),
            ),
          );
      }
      if (ev.type === "permission.requested" && "data" in ev) {
        const d = ev.data as {
          requestId: string;
          permissionRequest: Parameters<PermissionHandler>[0];
          promptRequest?: unknown;
          assistedApprovalAssessment?: unknown;
        };
        const inv = {
          sessionId: this.sessionId,
          requestId: d.requestId,
          ...(d.promptRequest ? { promptRequest: d.promptRequest } : {}),
          ...(d.assistedApprovalAssessment
            ? { assistedApprovalAssessment: d.assistedApprovalAssessment }
            : {}),
        } as Parameters<PermissionHandler>[1];
        const answer = Promise.resolve(
          this.onRequest(d.permissionRequest, inv),
        ) as Promise<PermissionRequestResult>;
        // An abort settles a pending request (the SDK ignores late answers).
        this.decisions.push(
          await Promise.race([
            answer,
            this.aborted.then(() => "aborted" as const),
          ]),
        );
      }
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  /** A handler's answer, or "aborted" when the turn is aborted first. */
  private settle<T>(answer: T | Promise<T>): Promise<T | "aborted"> {
    return Promise.race([
      Promise.resolve(answer),
      this.aborted.then(() => "aborted" as const),
    ]);
  }

  async abort(): Promise<void> {
    this.aborts++;
    this.abortNow();
  }

  async disconnect(): Promise<void> {}

  /** An event outside any recorded turn (e.g. `commands.changed`). */
  event(e: FixtureEvent): void {
    this.onEvent(e as SessionEvent);
  }
}

export class ReplayClient implements CopilotClientLike, CommandReplay {
  readonly sessions: ReplaySession[] = [];
  commands: CommandInfo[] = [];
  commandResults: CommandReplay["commandResults"] = {};
  metrics: UsageMetrics[] = [];
  quota: Record<string, QuotaSnapshot> = {};
  /** What `rpc.account.getQuota` returns; undefined: it fails. */
  accountQuota?: Record<string, QuotaSnapshot>;
  readonly created: CreateSessionOptions[] = [];
  readonly resumed: { id: string; options: ResumeSessionOptions }[] = [];
  /** The catalog `listModels()` returns (recorded, trimmed). */
  models: Model[] = loadModels();
  listed: SessionMetadata[] = [];
  /** A session's persisted journal, for `readPersistedEvents`. */
  journal: { id: string; type: string; data?: unknown }[] = [];
  readonly forks: { sessionId: string; toEventId?: string }[] = [];
  listModelsCalls = 0;

  constructor(private readonly turns: FixtureEvent[][]) {}

  async listModels() {
    this.listModelsCalls++;
    return this.models;
  }

  async listSessions(filter?: SessionListFilter) {
    return this.listed.filter(
      (m) =>
        !filter?.workingDirectory ||
        m.context?.workingDirectory === filter.workingDirectory,
    );
  }

  readonly rpc = {
    account: {
      getQuota: async () => {
        if (!this.accountQuota) throw new Error("offline");
        return { quotaSnapshots: this.accountQuota };
      },
    },
    sessions: {
      readPersistedEvents: async (p: {
        sessionId: string;
        cursor?: string;
      }) => {
        // two pages, to exercise paging
        const half = Math.ceil(this.journal.length / 2);
        return p.cursor
          ? { events: this.journal.slice(half), cursor: "end", hasMore: false }
          : {
              events: this.journal.slice(0, half),
              cursor: "p2",
              hasMore: true,
            };
      },
      fork: async (p: { sessionId: string; toEventId?: string }) => {
        this.forks.push(p);
        return { sessionId: `${p.sessionId}-fork` };
      },
    },
  };

  async start() {}
  async stop() {}

  async createSession(options: CreateSessionOptions) {
    this.created.push(options);
    const s = new ReplaySession(this.turns, options, this);
    this.sessions.push(s);
    return s;
  }

  async resumeSession(id: string, options: ResumeSessionOptions) {
    this.resumed.push({ id, options });
    const s = new ReplaySession(this.turns, options, this);
    this.sessions.push(s);
    return s;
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
  client: ReplayClient;
  canElicit: boolean;
  /** Every update with the session it was sent on (sub-agents have their own). */
  sent: { sessionId: string; update: Update }[];
  elicitations: Record<string, unknown>[];
  updates: Update[];
  permissions: Record<string, unknown>[];
  ledger: Record<string, unknown>[];
  /** `quota/status_update`s, in order. */
  quota: Record<string, unknown>[];
  agent: acp2.ClientConnection["agent"];
  v1?: acp1.ClientConnection["agent"];
  close(): void;
}

/**
 * The Copilot engine behind the real acp-core agent, replaying `fixture`,
 * driven by an in-memory ACP client of the given protocol version.
 */
export function harness(
  fixture: Fixture,
  opts: {
    proto?: 1 | 2;
    ledger?: boolean;
    answer?: (req: Record<string, unknown>) => Answer | Promise<Answer>;
    /** Advertise form elicitation and answer each form with this. */
    elicit?: (req: Record<string, unknown>) => Record<string, unknown>;
    settings?: CopilotSettings;
  } = {},
): Harness {
  const client = new ReplayClient(fixture.turns);
  const engine = new CopilotEngine({
    client: () => client,
    version: "0.0.0",
    ...(opts.settings ? { settings: opts.settings } : {}),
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
  if (opts.proto === 1) {
    const conn = acp1
      .client()
      .onNotification("session/update", ({ params }) => {
        updates.push(params.update as Update);
      })
      .onRequest("session/request_permission", ({ params }) => answer(params))
      .connect(pair.client);
    return {
      client,
      canElicit: false,
      sent,
      elicitations,
      updates,
      permissions,
      ledger,
      quota,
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
      // `updates` is the root session's view (the first id seen).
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
    client,
    canElicit: Boolean(opts.elicit),
    sent,
    elicitations,
    updates,
    permissions,
    ledger,
    quota,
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
    subAgents?: boolean;
    messaging?: boolean;
  } = {},
): Promise<string> {
  await h.agent.request("initialize", {
    protocolVersion: 2,
    info: { name: "test", version: "0" },
    capabilities: {
      ...(setup.ledger
        ? { _meta: { "sh.pgd.ai-leash": { ledger: true } } }
        : {}),
      ...(h.canElicit ? { elicitation: { form: {} } } : {}),
    },
  });
  const { sessionId } = await h.agent.request("session/new", {
    cwd: "/workspace",
    ...(setup.subAgents || setup.messaging
      ? {
          _meta: {
            "sh.pgd.ai-leash": {
              clientProvides: [
                ...(setup.subAgents ? ["subAgents"] : []),
                ...(setup.messaging ? ["messaging"] : []),
              ],
            },
          },
        }
      : {}),
    ...(setup.systemPrompt
      ? {
          systemPrompt: {
            mode: "append",
            content: [{ type: "text", text: setup.systemPrompt }],
          },
        }
      : {}),
    ...(setup.level
      ? {
          configOptions: [
            { configId: "permission-level", type: "id", value: setup.level },
          ],
        }
      : {}),
  });
  return sessionId;
}

/** Sends a prompt over v2 and waits for the turn's idle state. */
export async function promptV2(
  h: Harness,
  sessionId: string,
  text = "go",
): Promise<{ messageId: string; turn: Update[] }> {
  const mark = h.updates.length;
  const idles = () =>
    h.updates.slice(mark).filter((u) => u.state === "idle").length;
  const res = await h.agent.request("session/prompt", {
    sessionId,
    prompt: [{ type: "text", text }],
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
