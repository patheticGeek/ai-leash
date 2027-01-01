// Does `session.send()` with a slash-command prompt run the command in the
// runtime, or send it to the model as text? One prompt, cheapest model.
import { CopilotClient, type SessionEvent } from "@microsoft/copilot-sdk";
import { short, startRun, withTimeout } from "../lib/run.ts";

const run = startRun("copilot-43-send-slash");
const client = new CopilotClient({ mode: "coding-agent" });
await client.start();
const models = await client.listModels();
const cheapest = [...models]
  .filter((m) => m.policy?.state !== "disabled")
  .sort(
    (a, b) => (a.billing?.multiplier ?? 99) - (b.billing?.multiplier ?? 99),
  )[0];
run.note(`model ${cheapest?.id} ×${cheapest?.billing?.multiplier}`);
const types: string[] = [];
let idle: () => void = () => {};
const session = await client.createSession({
  model: cheapest?.id,
  workingDirectory: run.workspace,
  permissions: {
    mode: "manual",
    onRequest: () => ({ kind: "reject", feedback: "probe: no tools" }),
  },
  state: { memory: { enabled: false } },
  events: {
    streaming: true,
    onEvent: (e: SessionEvent) => {
      run.log(`event:${e.type}`, e);
      if (!(e as any).ephemeral || !e.type.endsWith("_delta"))
        types.push(e.type);
      if (e.type === "session.idle") idle();
    },
  },
});
const prompt = process.argv[2] ?? "/list-dirs";
const done = new Promise<void>((r) => (idle = r));
const id = await session.send({ prompt });
await withTimeout(done, 90_000, "idle").catch((e) => run.note(String(e)));
run.note(`send(${prompt}) → ${id}; events: ${[...new Set(types)].join(", ")}`);
const msgs = (await session.getEvents?.()) ?? [];
for (const e of msgs as any[])
  if (e.type === "assistant.message" || e.type === "user.message")
    run.note(`${e.type}: ${short(e.data?.content, 300)}`);
await session.disconnect?.();
await client.stop();
run.finish();
process.exit(0);
