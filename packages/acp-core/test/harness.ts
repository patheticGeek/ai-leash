import * as acp1 from "@agentclientprotocol/sdk";
import * as acp2 from "@agentclientprotocol/sdk/experimental/v2/unstable";
import { createAgent } from "../src/agent.js";
import type { Engine } from "../src/engine.js";

type Msg = acp2.AnyMessage;

/** Two in-memory streams wired back to back: an agent end and a client end. */
export function streamPair() {
  const toAgent = new TransformStream<Msg, Msg>();
  const toClient = new TransformStream<Msg, Msg>();
  return {
    agent: { readable: toAgent.readable, writable: toClient.writable },
    client: { readable: toClient.readable, writable: toAgent.writable },
  };
}

export type PermissionAnswer =
  | { outcome: "selected"; optionId: string }
  | { outcome: "cancelled" };

/** What a test client saw, in arrival order. */
export interface Seen {
  updates: { sessionId: string; update: Record<string, unknown> }[];
  permissions: Record<string, unknown>[];
  ledger: Record<string, unknown>[];
  elicitations: Record<string, unknown>[];
  /** `quota/status_update` notifications (v2). */
  quota: Record<string, unknown>[];
}

export interface ClientOptions {
  /** Opt into our ledger extension. */
  ledger?: boolean;
  answer?: (
    req: Record<string, unknown>,
  ) => PermissionAnswer | Promise<PermissionAnswer>;
  /** Advertise form elicitation and answer each form with this. */
  elicit?: (req: Record<string, unknown>) => Record<string, unknown>;
  /** v1: advertise `session.compaction`. */
  compaction?: boolean;
}

const LEDGER = "_sh.pgd.ai-leash/ledger";

/** A v2 client connected to `engine` through the protocol router. */
export function connectV2(engine: Engine, opts: ClientOptions = {}) {
  const pair = streamPair();
  createAgent(engine).connect(pair.agent);
  const seen: Seen = {
    updates: [],
    permissions: [],
    ledger: [],
    elicitations: [],
    quota: [],
  };
  const conn = acp2
    .client()
    .onNotification("quota/status_update", ({ params }) => {
      seen.quota.push(params as unknown as Record<string, unknown>);
    })
    .onRequest("elicitation/create", async ({ params }) => {
      const p = params as unknown as Record<string, unknown>;
      seen.elicitations.push(p);
      return (opts.elicit?.(p) ?? { action: "cancel" }) as never;
    })
    .onNotification("session/update", ({ params }) => {
      seen.updates.push({
        sessionId: params.sessionId,
        update: params.update as Record<string, unknown>,
      });
    })
    .onNotification(
      LEDGER,
      (p) => p as Record<string, unknown>,
      ({ params }) => {
        seen.ledger.push(params);
      },
    )
    .onRequest("session/request_permission", async ({ params }) => {
      seen.permissions.push(params as unknown as Record<string, unknown>);
      const outcome = (await opts.answer?.(
        params as unknown as Record<string, unknown>,
      )) ?? { outcome: "selected", optionId: "allow-once" };
      return { outcome };
    })
    .connect(pair.client);
  const init = () =>
    conn.agent.request("initialize", {
      protocolVersion: 2,
      info: { name: "test-client", version: "0.0.0" },
      capabilities: {
        ...(opts.ledger
          ? { _meta: { "sh.pgd.ai-leash": { ledger: true } } }
          : {}),
        ...(opts.elicit ? { elicitation: { form: {} } } : {}),
      },
    });
  return { agent: conn.agent, seen, init, close: () => conn.close() };
}

/** A v1 client connected to `engine` through the protocol router. */
export function connectV1(engine: Engine, opts: ClientOptions = {}) {
  const pair = streamPair();
  createAgent(engine).connect(pair.agent);
  const seen: Seen = {
    updates: [],
    permissions: [],
    ledger: [],
    elicitations: [],
    quota: [],
  };
  const conn = acp1
    .client()
    .onNotification("session/update", ({ params }) => {
      seen.updates.push({
        sessionId: params.sessionId,
        update: params.update as Record<string, unknown>,
      });
    })
    .onRequest("session/request_permission", async ({ params }) => {
      seen.permissions.push(params as unknown as Record<string, unknown>);
      const outcome = (await opts.answer?.(
        params as unknown as Record<string, unknown>,
      )) ?? { outcome: "selected", optionId: "allow-once" };
      return { outcome };
    })
    .connect(pair.client);
  const init = () =>
    conn.agent.request("initialize", {
      protocolVersion: 1,
      clientCapabilities: opts.compaction
        ? { session: { compaction: {} } }
        : {},
      clientInfo: { name: "test-client", version: "0.0.0" },
    });
  return { agent: conn.agent, seen, init, close: () => conn.close() };
}

/** Waits until `check` passes or times out (notifications are async). */
export async function until(check: () => boolean, ms = 2000): Promise<void> {
  const t0 = Date.now();
  while (!check()) {
    if (Date.now() - t0 > ms) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 5));
  }
}

export const kinds = (seen: Seen) =>
  seen.updates.map((u) => u.update.sessionUpdate as string);
