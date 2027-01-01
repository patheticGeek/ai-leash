import { startRun } from "../lib/run.ts";
import { approveAll, CopilotClient, MODEL, track, turn } from "./30-util.ts";

const run = startRun("copilot-31-explore");
let t = Date.now();
const client = new CopilotClient({ mode: "coding-agent" });
await client.start();
run.note(`start ${Date.now() - t}ms`);
t = Date.now();
const models = await client.listModels();
run.note(
  `listModels ${Date.now() - t}ms before any session, n=${models.length}`,
);
run.log("models", models);
console.log(JSON.stringify(models.slice(0, 3), null, 1));
console.log(models.map((m) => m.id).join(","));
const s = await client.createSession({
  model: MODEL,
  workingDirectory: run.workspace,
  permissions: { onRequest: approveAll },
});
const tr = track(run, s, "s");
console.log(
  "rpc keys",
  Object.keys(s.rpc),
  Object.keys(s.rpc.model ?? {}),
  Object.keys((s.rpc as any).mode ?? {}),
  Object.keys((s.rpc as any).options ?? {}),
  Object.keys((s.rpc as any).agent ?? {}),
);
console.log(
  "session proto",
  Object.getOwnPropertyNames(Object.getPrototypeOf(s)),
);
console.log("text:", await turn(s, "Say hi in 3 words."));
console.log([...new Set(tr.events.map((e) => e.type))].join(","));
await s.disconnect();
await client.stop();
run.finish();
process.exit(0);
