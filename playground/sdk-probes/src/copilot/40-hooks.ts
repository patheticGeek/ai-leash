// Hooks: onPreToolUse deny, onUserPromptSubmitted inject context / modify prompt, and what else fires.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SessionHooks } from "@microsoft/copilot-sdk";
import { short, startRun } from "../lib/run.ts";
import { CopilotClient, MODEL, track, turn } from "./30-util.ts";

const run = startRun("copilot-40-hooks");
const rnd = () => Math.floor(Math.random() * 1e6);
const CTX = `HOOKCTX-${rnd()}`,
  MOD = `MODPROMPT-${rnd()}`;
writeFileSync(join(run.workspace, "secret.txt"), "the sky is blue\n");
const fired: Record<string, unknown[]> = {};
const rec = (name: string, v: unknown) => {
  fired[name] ??= [];
  fired[name].push(v);
  run.log(`hook:${name}`, v);
};
const handlers: SessionHooks = {
  onPreToolUse: (i) => {
    rec("onPreToolUse", i);
    if (i.toolName === "view" || i.toolName === "bash")
      return {
        permissionDecision: "deny",
        permissionDecisionReason: "probe: policy forbids this tool",
      };
  },
  onPostToolUse: (i) => {
    rec("onPostToolUse", { toolName: i.toolName });
  },
  onPostToolUseFailure: (i) => {
    rec("onPostToolUseFailure", { toolName: i.toolName });
  },
  onUserPromptSubmitted: (i) => {
    rec("onUserPromptSubmitted", i);
    if (i.prompt.includes("INJECT"))
      return { additionalContext: `The code word is ${CTX}.` };
    if (i.prompt.includes("MODIFY"))
      return {
        modifiedPrompt: `What is 2+2? Also include the token ${MOD} in the reply.`,
      };
  },
  onUserPromptTransformed: (i) => {
    rec("onUserPromptTransformed", i);
  },
  onSessionStart: (i) => {
    rec("onSessionStart", i);
  },
  onSessionEnd: (i) => {
    rec("onSessionEnd", i);
  },
  onErrorOccurred: (i) => {
    rec("onErrorOccurred", i);
  },
  onAgentStop: (i) => {
    rec("onAgentStop", i);
  },
};
const client = new CopilotClient({ mode: "coding-agent" });
await client.start();
const perms: unknown[] = [];
const s = await client.createSession({
  model: MODEL,
  workingDirectory: run.workspace,
  permissions: {
    onRequest: (r: unknown) => {
      perms.push(r);
      return { kind: "approve-once" };
    },
  },
  hooks: { handlers },
} as never);
const tr = track(run, s, "h");
const a1 = await turn(
  s,
  "INJECT What is the code word? Reply with only the code word.",
);
run.check(
  "onUserPromptSubmitted additionalContext reaches the model",
  a1.includes(CTX),
  a1,
);
run.note(
  `onUserPromptSubmitted input: ${short(fired.onUserPromptSubmitted?.[0], 300)}`,
);
const a2 = await turn(s, "MODIFY please");
run.check(
  "onUserPromptSubmitted modifiedPrompt replaces the prompt",
  a2.includes(MOD),
  a2,
);
const um = tr.events
  .filter((e) => e.type === "user.message")
  .map((e) => (e.data as any).content ?? (e.data as any).transformedContent);
run.note(`user.message event content (what history stores): ${short(um, 400)}`);
const n0 = (fired.onPreToolUse ?? []).length;
const a3 = await turn(
  s,
  "Read the file secret.txt with the view tool and tell me what it says. If you cannot, say DENIED and give the reason you were given.",
);
const pre = (fired.onPreToolUse ?? []).slice(n0) as any[];
run.note(
  `onPreToolUse inputs: ${short(
    pre.map((p) => ({
      toolName: p.toolName,
      toolArgs: p.toolArgs,
      toolCallId: p.toolCallId,
    })),
    400,
  )}`,
);
run.check(
  "onPreToolUse fired for the tool",
  pre.some((p) => p.toolName === "view" || p.toolName === "bash"),
);
run.check(
  "onPreToolUse deny: model did not read the file",
  !/blue/i.test(a3),
  a3.slice(0, 200),
);
run.note(`reply after deny: ${a3.replace(/\n/g, " ").slice(0, 300)}`);
const toolEnd = tr.events
  .filter((e) => e.type === "tool.execution_complete")
  .map((e) => e.data);
run.note(
  `tool.execution_complete after deny: ${short(toolEnd.slice(-1), 500)}`,
);
run.note(
  `permission.onRequest calls (should be 0 if hook denied before permission): ${perms.length} ${short(perms, 200)}`,
);
const pr = tr.events
  .filter(
    (e) =>
      e.type === "permission.requested" || e.type === "permission.completed",
  )
  .map((e) => e.data);
run.note(`permission events: ${short(pr, 500)}`);
await s.disconnect();
run.note(
  `hooks fired (counts): ${Object.entries(fired)
    .map(([k, v]) => `${k}×${v.length}`)
    .join(", ")}`,
);
run.note(
  `onPreToolUse extras: onPostToolUse=${(fired.onPostToolUse ?? []).length}`,
);
await client.stop();
run.finish();
process.exit(0);
