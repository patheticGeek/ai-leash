import { readFileSync } from "node:fs";
import * as acp1 from "@agentclientprotocol/sdk";
import * as acp2 from "@agentclientprotocol/sdk/experimental/v2/unstable";
import { createAgent } from "@ai-leash/acp-core";
import type {
  CreateSessionOptions,
  MessageOptions,
  PermissionHandler,
  PermissionRequestResult,
  ResumeSessionOptions,
  SessionEvent,
} from "@microsoft/copilot-sdk";
import type { CopilotClientLike, CopilotSessionLike } from "../src/engine.js";
import { CopilotEngine } from "../src/engine.js";

/** One recorded event, or `@abort`: where the probe called `abort()`. */
export type FixtureEvent =
  | { type: string; data: Record<string, unknown>; ephemeral?: boolean }
  | { type: "@abort" };

export interface Fixture {
  source: string;
  notes: string;
  turns: FixtureEvent[][];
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
  readonly modes: string[] = [];
  aborts = 0;
  private next = 0;
  private abortNow!: () => void;
  private aborted: Promise<void>;
  private readonly onEvent: (e: SessionEvent) => void;
  private readonly onRequest: PermissionHandler;

  constructor(
    private readonly turns: FixtureEvent[][],
    readonly options: CreateSessionOptions | ResumeSessionOptions,
  ) {
    const onEvent = options.events?.onEvent;
    const onRequest = options.permissions?.onRequest;
    if (!onEvent || !onRequest) throw new Error("engine must pass handlers");
    this.onEvent = onEvent;
    this.onRequest = onRequest;
    this.aborted = this.freshAbort();
  }

  readonly permissionModeResult = { success: true, mode: "manual" };

  readonly rpc = {
    permissions: {
      setMode: async ({ mode }: { mode: string }) => {
        this.modes.push(mode);
        return { success: true, mode };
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

  async abort(): Promise<void> {
    this.aborts++;
    this.abortNow();
  }

  async disconnect(): Promise<void> {}
}

export class ReplayClient implements CopilotClientLike {
  readonly sessions: ReplaySession[] = [];
  readonly created: CreateSessionOptions[] = [];
  readonly resumed: { id: string; options: ResumeSessionOptions }[] = [];

  constructor(private readonly turns: FixtureEvent[][]) {}

  async start() {}
  async stop() {}

  async createSession(options: CreateSessionOptions) {
    this.created.push(options);
    const s = new ReplaySession(this.turns, options);
    this.sessions.push(s);
    return s;
  }

  async resumeSession(id: string, options: ResumeSessionOptions) {
    this.resumed.push({ id, options });
    const s = new ReplaySession(this.turns, options);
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
  | { outcome: "selected"; optionId: string }
  | { outcome: "cancelled" };

export interface Harness {
  client: ReplayClient;
  updates: Update[];
  permissions: Record<string, unknown>[];
  ledger: Record<string, unknown>[];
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
  } = {},
): Harness {
  const client = new ReplayClient(fixture.turns);
  const engine = new CopilotEngine({ client: () => client, version: "0.0.0" });
  const pair = streamPair();
  createAgent(engine).connect(pair.agent);
  const updates: Update[] = [];
  const permissions: Record<string, unknown>[] = [];
  const ledger: Record<string, unknown>[] = [];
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
      updates,
      permissions,
      ledger,
      agent: undefined as never,
      v1: conn.agent,
      close: () => conn.close(),
    };
  }
  const conn = acp2
    .client()
    .onNotification("session/update", ({ params }) => {
      updates.push(params.update as Update);
    })
    .onNotification(
      "_sh.pgd.ai-leash/ledger",
      (p) => p as Record<string, unknown>,
      ({ params }) => {
        ledger.push(params);
      },
    )
    .onRequest("session/request_permission", ({ params }) => answer(params))
    .connect(pair.client);
  return {
    client,
    updates,
    permissions,
    ledger,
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
  } = {},
): Promise<string> {
  await h.agent.request("initialize", {
    protocolVersion: 2,
    info: { name: "test", version: "0" },
    capabilities: setup.ledger
      ? { _meta: { "sh.pgd.ai-leash": { ledger: true } } }
      : {},
  });
  const { sessionId } = await h.agent.request("session/new", {
    cwd: "/workspace",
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
