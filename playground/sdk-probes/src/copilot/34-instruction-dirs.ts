// Follow-up: why does instructions.directories load nothing? Try discovery on, and ask the model.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startRun } from "../lib/run.ts";
import { approveAll, CopilotClient, MODEL, track, turn } from "./30-util.ts";

const run = startRun("copilot-34-instruction-dirs");
const rnd = () => Math.floor(Math.random() * 1e6);
const ws = run.workspace;
const W = {
  a: `DIRA-${rnd()}`,
  b: `DIRB-${rnd()}`,
  c: `DIRC-${rnd()}`,
  d: `DIRD-${rnd()}`,
};
mkdirSync(join(ws, "ia"), { recursive: true });
writeFileSync(join(ws, "ia", "AGENTS.md"), `Word A is ${W.a}.\n`);
mkdirSync(join(ws, "ib/.github"), { recursive: true });
writeFileSync(
  join(ws, "ib/.github/copilot-instructions.md"),
  `Word B is ${W.b}.\n`,
);
mkdirSync(join(ws, "ic/.github/instructions"), { recursive: true });
writeFileSync(
  join(ws, "ic/.github/instructions/x.instructions.md"),
  `---\napplyTo: "**"\n---\nWord C is ${W.c}.\n`,
);
mkdirSync(join(ws, "id"), { recursive: true });
writeFileSync(join(ws, "id/CLAUDE.md"), `Word D is ${W.d}.\n`);
for (const d of ["ia", "ib", "ic", "id"])
  mkdirSync(join(ws, d, ".git"), { recursive: true });
const dirs = ["ia", "ib", "ic", "id"].map((d) => join(ws, d));
const client = new CopilotClient({ mode: "coding-agent" });
await client.start();
for (const [label, extra] of [
  ["directories only", {}],
  ["+enableConfigDiscovery", { enableConfigDiscovery: true }],
  ["+onDemandDiscovery", {}],
  ["noskip (.git in each dir)", {}],
] as const) {
  const s = await client.createSession({
    model: MODEL,
    workingDirectory: ws,
    permissions: { onRequest: approveAll },
    ...extra,
    instructions: {
      ...(label.startsWith("noskip") ? {} : { skipCustomInstructions: true }),
      directories: dirs,
      ...(label === "+onDemandDiscovery" ? { onDemandDiscovery: true } : {}),
    },
  } as never);
  const t = track(run, s, label);
  const text = await turn(
    s,
    "List every 'Word X is Y.' fact you were given in your instructions, verbatim. If none, say NONE.",
  );
  const sm = (
    t.events.find((e) => e.type === "system.message")!.data as {
      content: string;
    }
  ).content;
  run.note(
    `${label}: in prompt ${Object.entries(W)
      .map(([k, v]) => `${k}=${sm.includes(v)}`)
      .join(" ")}; model says: ${text.replace(/\n/g, " ").slice(0, 200)}`,
  );
  await s.disconnect();
}
await client.stop();
run.finish();
process.exit(0);
