// ExitPlanMode in plan mode: input shape, approve vs reject, mode afterwards.

import { readFileSync } from "node:fs";
import { startRun } from "../lib/run.ts";
import { go, j } from "./10-harness.ts";

const run = startRun("claude-15-plan");
const PROMPT =
  "Plan, then (once the plan is approved) implement: create a file hello.txt containing 'hi'. Use the plan-mode workflow (present the plan via ExitPlanMode), and after approval write the file with the Write tool.";

async function trial(
  name: string,
  decideExit: (input: any) => any,
  startMode: any = "plan",
) {
  console.log(`\n== ${name}`);
  const seq: string[] = [];
  const d = await go(run, name, PROMPT, {
    permissionMode: startMode,
    maxTurns: 10,
    canUseTool: async (tool, input, o) => {
      const { signal, ...rest } = o as any;
      seq.push(tool);
      console.log(
        `  canUseTool ${tool} input=${j(input, 1200)}\n    options=${j(rest, 500)}`,
      );
      if (tool === "ExitPlanMode") return decideExit(input);
      return { behavior: "allow" };
    },
  });
  const _modes = [...new Set(d.types)];
  const logFile = `${run.dir}/events.jsonl`;
  const statusModes = readFileSync(logFile, "utf8")
    .split("\n")
    .filter((l) => l.includes(`"kind":"${name}:`) && /permissionMode/.test(l))
    .map((l) => {
      const o = JSON.parse(l);
      return `${o.kind}:${o.data.permissionMode ?? o.data.status ?? ""}`;
    });
  console.log(
    `  canUseTool sequence: ${seq}\n  tools called: ${d.toolUses.map((t) => t.name)}\n  tool results: ${j(
      d.toolResults.map((r) => ({ c: r.content, e: r.is_error })),
      900,
    )}\n  msgs w/ permissionMode: ${[...new Set(statusModes)]}\n  agent: ${d.text.slice(0, 300)} ${d.error ?? ""}`,
  );
  return { d, seq };
}
await trial("approve-plain", () => ({ behavior: "allow" }));
await trial("approve-with-setMode-default", () => ({
  behavior: "allow",
  updatedPermissions: [
    { type: "setMode", mode: "default", destination: "session" },
  ],
}));
await trial("reject", () => ({
  behavior: "deny",
  message: "Plan rejected: also add a README.md to the plan",
}));
run.finish();
process.exit(0);
