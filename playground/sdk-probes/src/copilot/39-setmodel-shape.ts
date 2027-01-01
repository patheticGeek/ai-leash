// Which setModel options shape actually applies reasoning effort?
import { short, startRun } from "../lib/run.ts";
import { approveAll, CopilotClient, track, turn } from "./30-util.ts";

const run = startRun("copilot-39-setmodel-shape");
const client = new CopilotClient({ mode: "coding-agent" });
await client.start();
const M = "gpt-5.6-luna";
const s = await client.createSession({
  model: M,
  workingDirectory: run.workspace,
  permissions: { onRequest: approveAll },
});
const tr = track(run, s, "x");
const eff = () =>
  tr.events
    .filter((e) => e.type === "assistant.usage")
    .map((e) => (e.data as any).reasoningEffort)
    .at(-1);
await turn(s, "Say ok.");
run.note(`default effort used: ${eff()}`);
await s.setModel(M, { inference: { reasoningEffort: "low" } } as never);
await turn(s, "Say ok.");
run.check(
  "setModel(m, {inference:{reasoningEffort:'low'}}) applies (README/type shape)",
  eff() === "low",
  eff(),
);
await s.setModel(M, { reasoningEffort: "high" } as never);
await turn(s, "Say ok.");
run.check(
  "setModel(m, {reasoningEffort:'high'}) applies (flat shape)",
  eff() === "high",
  eff(),
);
await s.setModel(M, { inference: { reasoningEffort: "xhigh" } } as never);
await turn(s, "Say ok.");
run.check("inference shape applies a 2nd time", eff() === "xhigh", eff());
const r = await (s as any)
  .switchModel("claude-haiku-4.5", { inference: { reasoningEffort: "high" } })
  .catch((e: Error) => e.message);
run.note(`switchModel to no-effort model with effort → ${short(r, 300)}`);
await turn(s, "Say ok.");
run.note(
  `after that, usage effort: ${eff()}; errors: ${short(
    tr.events.filter((e) => /error/i.test(e.type)).map((e) => e.data),
    300,
  )}`,
);
// switching BACK to effort-capable model: is the old effort kept?
await s.setModel(M);
await turn(s, "Say ok.");
run.note(`switch back to ${M} with no effort option → usage effort ${eff()}`);
await client.stop();
run.finish();
process.exit(0);
