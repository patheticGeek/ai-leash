// Copilot basics: model catalogue, a system-prompt marker, the event stream
// of one turn, usage, and whether the system prompt survives a cold resume.
import {
  CopilotClient,
  type CopilotSession,
  type SessionEvent,
} from "@microsoft/copilot-sdk";
import { short, startRun, withTimeout } from "../lib/run.ts";

const run = startRun("copilot-01-basics");
const MARKER = `LEASH-${Math.floor(Math.random() * 1e6)}`;
const model = process.env.PROBE_MODEL;

const client = new CopilotClient({ mode: "coding-agent" });
await client.start();

const models = await client.listModels();
run.log("models", models);
run.note(
  `models: ${models
    .map(
      (m) =>
        `${m.id}×${m.billing?.multiplier ?? "?"}${m.supportedReasoningEfforts ? `[${m.supportedReasoningEfforts.join("/")}]` : ""}`,
    )
    .join(", ")}`,
);
const cheapest = [...models]
  .filter((m) => m.policy?.state !== "disabled")
  .sort(
    (a, b) => (a.billing?.multiplier ?? 99) - (b.billing?.multiplier ?? 99),
  )[0];
const chosen = model ?? cheapest?.id;
run.note(`using model ${chosen}`);

const seen = new Map<string, number>();
function track(session: CopilotSession, tag: string) {
  return session.on((e: SessionEvent) => {
    seen.set(e.type, (seen.get(e.type) ?? 0) + 1);
    run.log(`${tag}:${e.type}`, e);
  });
}

async function turn(session: CopilotSession, prompt: string) {
  let text = "";
  const done = new Promise<void>((resolve) => {
    const off = session.on((e: SessionEvent) => {
      if (e.type === "assistant.message")
        text += (e.data as { content?: string }).content ?? "";
      if (e.type === "session.idle") {
        off();
        resolve();
      }
    });
  });
  const messageId = await session.send({ prompt });
  await withTimeout(done, 180_000, prompt);
  return { messageId, text };
}

const session = await client.createSession({
  model: chosen,
  workingDirectory: run.workspace,
  systemMessage: {
    mode: "append",
    content: `When asked for the marker, reply with exactly ${MARKER} and nothing else.`,
  },
  permissions: {
    mode: "manual",
    onRequest: (req) => {
      run.log("permission", req);
      return { kind: "reject", feedback: "probe: no tools in this test" };
    },
  },
  events: { streaming: true },
});
track(session, "s1");
run.log("session", {
  id: session.sessionId,
  workspacePath: session.workspacePath,
  capabilities: session.capabilities,
});

const t1 = await turn(session, "What is the marker?");
run.log("turn1", t1);
run.check(
  "send() returns the user message id",
  typeof t1.messageId === "string",
  t1.messageId,
);
run.check(
  "systemMessage append reaches the model",
  t1.text.includes(MARKER),
  t1.text,
);

const events = await session.getEvents();
run.log("getEvents", events);
const persisted = new Set(events.map((e) => e.type));
run.note(`persisted event types: ${[...persisted].join(", ")}`);
run.note(
  `live event types: ${[...seen.entries()].map(([k, v]) => `${k}×${v}`).join(", ")}`,
);
run.check("assistant.usage seen live", seen.has("assistant.usage"));
run.check(
  "assistant.usage NOT in getEvents (ephemeral)",
  !persisted.has("assistant.usage"),
);
const usage = events.find((e) => e.type === "assistant.usage") ?? null;
run.log("usage-in-history", usage);

const id = session.sessionId;
await session.disconnect();

// Cold-ish resume: new client, no systemMessage supplied.
await client.stop();
const client2 = new CopilotClient({ mode: "coding-agent" });
await client2.start();
const resumed = await client2.resumeSession(id, {
  workingDirectory: run.workspace,
  permissions: { onRequest: () => ({ kind: "reject" }) },
});
track(resumed, "s2");
const t2 = await turn(
  resumed,
  "What is the marker again? Reply with only the marker.",
);
run.log("turn2", t2);
run.check(
  "systemMessage persists across resume without re-supplying it",
  t2.text.includes(MARKER),
  t2.text,
);

const sessions = await client2.listSessions();
run.log("listSessions", sessions);
run.check(
  "listSessions includes the probe session",
  sessions.some((s) => s.sessionId === id),
  short(sessions.slice(0, 2)),
);

await resumed.disconnect();
await client2.stop();
run.finish();
process.exit(0);
