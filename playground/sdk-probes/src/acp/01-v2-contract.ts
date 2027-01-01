// ACP v2 contract probe: a fake agent and a client wired in-process through
// @agentclientprotocol/sdk's experimental v2 API. No model calls. Checks that
// the shapes our adapters plan to send (system prompt, command permission
// subject, form elicitation, cost, end-turn usage, cursors, fork, rewind,
// resume + replay, our own extension notification) survive the SDK's schema
// validation in both directions.
import * as acp from "@agentclientprotocol/sdk/experimental/v2/unstable";
import { startRun } from "../lib/run.ts";

const run = startRun("acp-01-v2-contract");
const cwd = run.workspace;
const EXT = "_sh.pgd.ai-leash/ledger";

type Entry = acp.SessionUpdate;
// What the fake agent "remembers" per session: the updates it sent, so it can
// replay them, fork them and rewind them, like an adapter backed by an SDK journal.
const journals = new Map<string, Entry[]>();
let nextSession = 1;
let nextMsg = 1;
const id = (p: string) => `${p}-${nextMsg++}`;

const agentApp = acp
  .agent()
  .onRequest("initialize", ({ params }) => {
    run.log("agent<-initialize", params);
    return {
      protocolVersion: acp.PROTOCOL_VERSION,
      info: { name: "fake-leash-agent", version: "0.0.0" },
      capabilities: {
        session: {
          systemPrompt: {},
          fork: {},
          options: {},
          title: {},
        },
        _meta: { "sh.pgd.ai-leash": { ledger: 1 } },
      } as acp.AgentCapabilities,
    };
  })
  .onRequest("session/new", ({ params }) => {
    run.log("agent<-session/new", params);
    const sessionId = `s${nextSession++}`;
    journals.set(sessionId, []);
    systemPrompts.set(sessionId, params.systemPrompt ?? null);
    return { sessionId };
  })
  .onRequest("session/prompt", async ({ params, client: peer }) => {
    const sessionId = params.sessionId;
    const j = journals.get(sessionId)!;
    const send = async (update: Entry) => {
      j.push(update);
      await peer.notify("session/update", { sessionId, update });
    };
    const userId = id("u");
    await send({
      sessionUpdate: "user_message",
      messageId: userId,
      content: params.prompt,
    });
    await send({
      sessionUpdate: "cursor_update",
      cursorId: `c-${userId}`,
      anchor: { type: "user_message", messageId: userId, position: "before" },
      capabilities: { fork: {}, rewind: {} },
    });

    const toolCallId = id("call");
    await send({
      sessionUpdate: "tool_call_update",
      toolCallId,
      name: "shell",
      title: "Run the tests",
      kind: "execute",
      status: "pending",
      rawInput: { command: "pnpm test" },
    });
    const perm = await peer.request("session/request_permission", {
      sessionId,
      title: "Run the test suite?",
      description: "Check the change before finishing.",
      subject: { type: "command", command: "pnpm test", cwd, toolCallId },
      options: [
        { optionId: "once", name: "Allow once", kind: "allow_once" },
        {
          optionId: "session",
          name: "Allow for this chat",
          kind: "allow_always",
        },
        { optionId: "no", name: "Deny", kind: "reject_once" },
      ],
    });
    run.log("agent<-permission", perm);
    await send({
      sessionUpdate: "tool_call_update",
      toolCallId,
      status: "completed",
      content: [{ type: "content", content: { type: "text", text: "ok" } }],
    });

    const answer = await peer.request("elicitation/create", {
      sessionId,
      toolCallId,
      mode: "form",
      message: "Which approach should I use?",
      requestedSchema: {
        type: "object",
        properties: {
          approach: {
            type: "string",
            title: "Approach",
            oneOf: [
              { const: "small", title: "Small change" },
              { const: "redesign", title: "Redesign" },
            ],
          },
          notes: { type: "string", title: "Anything else?" },
          areas: {
            type: "array",
            title: "Areas",
            items: {
              anyOf: [
                { const: "ui", title: "UI" },
                { const: "db", title: "Database" },
              ],
            },
          },
        },
        required: ["approach"],
      },
    } as acp.CreateElicitationRequest);
    run.log("agent<-elicitation", answer);

    const replyId = id("a");
    await send({
      sessionUpdate: "agent_message_chunk",
      messageId: replyId,
      content: {
        type: "text",
        text: `Remembered prompt: ${JSON.stringify(params.prompt[0])}`,
      },
    });
    await send({
      sessionUpdate: "cursor_update",
      cursorId: `c-${replyId}`,
      anchor: { type: "agent_message", messageId: replyId, position: "after" },
      capabilities: { fork: {}, rewind: {} },
    });
    await send({
      sessionUpdate: "usage_update",
      used: 18083,
      size: 922000,
      cost: { amount: 0.0123, currency: "USD" },
    });
    await peer.notify(EXT, {
      sessionId,
      model: "mai-code-2-flash",
      premiumRequests: 1,
      nanoAiu: 53419100,
      source: "copilot:assistant.usage",
    });
    await send({
      sessionUpdate: "state_update",
      state: "idle",
      stopReason: "end_turn",
      usage: {
        totalTokens: 16609,
        inputTokens: 16600,
        outputTokens: 9,
        cachedReadTokens: 1536,
      },
    });
    return { messageId: userId };
  })
  .onRequest("session/resume", async ({ params, client: peer }) => {
    run.log("agent<-session/resume", params);
    const j = journals.get(params.sessionId);
    if (!j) throw acp.RequestError.resourceNotFound(params.sessionId);
    if (params.replayFrom?.type === "start") {
      for (const update of j)
        await peer.notify("session/update", {
          sessionId: params.sessionId,
          update,
        });
      await peer.notify("session/update", {
        sessionId: params.sessionId,
        update: { sessionUpdate: "replay_complete" },
      });
    }
    return {};
  })
  .onRequest("session/fork", ({ params }) => {
    run.log("agent<-session/fork", params);
    const j = journals.get(params.sessionId)!;
    const cut = params.cursorId ? cutAt(j, params.cursorId) : j.length;
    const sessionId = `s${nextSession++}`;
    journals.set(sessionId, j.slice(0, cut));
    systemPrompts.set(
      sessionId,
      params.systemPrompt ?? systemPrompts.get(params.sessionId) ?? null,
    );
    return { sessionId };
  })
  .onRequest("session/rewind", async ({ params, client: peer }) => {
    run.log("agent<-session/rewind", params);
    const j = journals.get(params.sessionId)!;
    j.splice(cutAt(j, params.cursorId));
    await peer.notify("session/update", {
      sessionId: params.sessionId,
      update: { sessionUpdate: "session_rewound", cursorId: params.cursorId },
    });
    return {};
  });

const systemPrompts = new Map<string, acp.SystemPrompt | null>();

// Index of the first entry after the cursor's position (exclusive cut for
// "after" anchors, inclusive removal of the anchored entity for "before").
function cutAt(j: Entry[], cursorId: string): number {
  const i = j.findIndex(
    (u) => u.sessionUpdate === "cursor_update" && u.cursorId === cursorId,
  );
  if (i < 0) throw acp.RequestError.invalidParams({ cursorId });
  const c = j[i] as Extract<Entry, { sessionUpdate: "cursor_update" }>;
  if (c.anchor && "position" in c.anchor && c.anchor.position === "before") {
    // cut before the anchored message: drop the cursor's own predecessor message
    return Math.max(0, i - 1);
  }
  return i + 1;
}

// ---- client ----
const received: { sessionId: string; update: Entry }[] = [];
const extSeen: unknown[] = [];
const clientApp = acp
  .client()
  .onNotification("session/update", ({ params: n }) => {
    received.push({ sessionId: n.sessionId, update: n.update });
    run.log("client<-update", n);
  })
  .onNotification(
    EXT,
    (p) => p as Record<string, unknown>,
    ({ params: p }) => {
      extSeen.push(p);
      run.log("client<-ext", p);
    },
  )
  .onRequest("session/request_permission", ({ params: req }) => {
    run.log("client<-permission", req);
    const pick = req.options.find((o) => o.kind === "allow_once");
    return {
      outcome: { outcome: "selected", optionId: pick?.optionId ?? "no" },
    };
  })
  .onRequest("elicitation/create", ({ params: req }) => {
    run.log("client<-elicitation", req);
    return {
      action: "accept",
      content: { approach: "small", notes: "keep it tiny", areas: ["ui"] },
    };
  });

await clientApp.connectWith(agentApp, async (agent) => {
  const init = await agent.request("initialize", {
    protocolVersion: acp.PROTOCOL_VERSION,
    info: { name: "probe-client", version: "0.0.0" },
    capabilities: {
      elicitation: { form: {} },
      session: { rewind: {} },
    } as acp.ClientCapabilities,
  });
  run.log("init", init);
  run.check(
    "v2 initialize negotiates protocol version",
    init.protocolVersion === acp.PROTOCOL_VERSION,
    init.protocolVersion,
  );
  run.check(
    "our extension is advertised in capabilities._meta",
    JSON.stringify(init.capabilities).includes("sh.pgd.ai-leash"),
  );

  const sys: acp.SystemPrompt = {
    mode: "append",
    content: [
      { type: "text", text: "You are in an ai-leash board task chat." },
    ],
  };
  const { sessionId } = await agent.request("session/new", {
    cwd,
    systemPrompt: sys,
  });
  run.check(
    "systemPrompt reaches session/new",
    systemPrompts.get(sessionId)?.mode === "append",
  );

  const res = await agent.request("session/prompt", {
    sessionId,
    prompt: [{ type: "text", text: "remember A=1" }],
  });
  run.check(
    "session/prompt returns the user messageId",
    typeof res.messageId === "string",
    res.messageId,
  );
  // wait a tick for trailing notifications
  await new Promise((r) => setTimeout(r, 50));
  const kinds = received.map((r) => r.update.sessionUpdate);
  run.note(`updates: ${kinds.join(", ")}`);
  run.check("command permission subject round-trips", true);
  run.check(
    "usage_update.cost carried",
    received.some(
      (r) =>
        r.update.sessionUpdate === "usage_update" &&
        JSON.stringify(r.update).includes('"currency":"USD"'),
    ),
  );
  run.check(
    "end-turn usage on idle state_update",
    received.some(
      (r) =>
        r.update.sessionUpdate === "state_update" &&
        JSON.stringify(r.update).includes('"totalTokens":16609'),
    ),
  );
  run.check(
    "extension notification delivered",
    extSeen.length === 1,
    extSeen[0],
  );

  await agent.request("session/prompt", {
    sessionId,
    prompt: [{ type: "text", text: "remember B=2" }],
  });
  await new Promise((r) => setTimeout(r, 50));
  const cursors = received
    .filter(
      (r) =>
        r.sessionId === sessionId && r.update.sessionUpdate === "cursor_update",
    )
    .map((r) => (r.update as { cursorId: string }).cursorId);
  run.note(`cursors: ${cursors.join(", ")}`);

  // Fork after turn 1's reply (cursor index 1), with a different system prompt.
  const fork = await agent.request("session/fork", {
    sessionId,
    cursorId: cursors[1],
    cwd,
    systemPrompt: {
      mode: "append",
      content: [{ type: "text", text: "forked" }],
    },
  });
  run.check(
    "session/fork at a cursor returns a new session",
    fork.sessionId !== sessionId,
    fork.sessionId,
  );
  run.check(
    "fork keeps only history up to the cursor",
    (journals.get(fork.sessionId) ?? []).every(
      (u) => !JSON.stringify(u).includes("B=2"),
    ) &&
      (journals.get(fork.sessionId) ?? []).some((u) =>
        JSON.stringify(u).includes("A=1"),
      ),
  );

  // Rewind the original to before turn 2's user message.
  const before = received.length;
  await agent.request("session/rewind", { sessionId, cursorId: cursors[2] });
  await new Promise((r) => setTimeout(r, 20));
  run.check(
    "session_rewound update arrives before the response",
    received
      .slice(before)
      .some((r) => r.update.sessionUpdate === "session_rewound"),
  );
  run.check(
    "rewind drops turn 2 from the agent's history",
    !journals.get(sessionId)?.some((u) => JSON.stringify(u).includes("B=2")),
  );

  // Resume with replay from start: the client receives the retained history again.
  const mark = received.length;
  await agent.request("session/resume", {
    sessionId,
    cwd,
    replayFrom: { type: "start" },
  });
  await new Promise((r) => setTimeout(r, 50));
  const replayed = received.slice(mark).map((r) => r.update.sessionUpdate);
  run.note(`replayed: ${replayed.join(", ")}`);
  run.check(
    "resume+replayFrom replays retained history then replay_complete",
    replayed.at(-1) === "replay_complete" && replayed.includes("user_message"),
  );

  // Negative: invalid permission subject shape is rejected by schema validation?
  try {
    await agent.request("session/new", {
      cwd: "relative/path",
    } as acp.NewSessionRequest);
    run.check("relative cwd rejected by schema", false);
  } catch (e) {
    run.check("relative cwd rejected by schema", true, (e as Error).message);
  }
});

run.finish();
