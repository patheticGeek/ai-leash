// Permission modes: which calls reach canUseTool, auto availability, live setPermissionMode.
import { startRun } from "../lib/run.ts";
import { go, j } from "./10-harness.ts";

const run = startRun("claude-12-modes");
const PROMPT =
  "Do these in order with separate tool calls: (1) Write 'x' to m.txt with the Write tool; (2) run bash `echo hi`; (3) Read /etc/hostname with the Read tool; (4) run bash `curl -s https://example.com -o dl.html`. Then give a one-line report of what succeeded or was refused.";
const rows: any[] = [];
async function mode(model: string, pm: string, extra: any = {}) {
  const asked: string[] = [];
  const d = await go(run, `${model}-${pm}`, PROMPT, {
    model,
    permissionMode: pm as any,
    ...extra,
    canUseTool: async (tool, input, o) => {
      asked.push(
        `${tool}:${j(input, 70)}${(o as any).decisionReason ? ` [${(o as any).decisionReason}]` : ""}`,
      );
      return { behavior: "allow" };
    },
  });
  const row = {
    model,
    pm,
    initMode: d.system?.permissionMode,
    initModel: d.system?.model,
    askedCanUseTool: asked,
    toolsCalled: d.toolUses.map((t) => t.name),
    denials: d.result?.permission_denials?.map((x: any) => x.tool_name),
    permissionDeniedMsgs: d.denied.map((x) => ({
      tool: x.tool_name,
      type: x.decision_reason_type,
      reason: x.decision_reason,
    })),
    errs: d.toolResults
      .filter((r) => r.is_error)
      .map((r) => String(j(r.content, 160))),
    error: d.error,
    resultSubtype: d.result?.subtype,
    text: d.text.slice(0, 200),
  };
  rows.push(row);
  console.log(
    `\n== ${model} / ${pm}\n${JSON.stringify(row, null, 1).slice(0, 1800)}`,
  );
}
for (const pm of ["default", "acceptEdits", "plan", "dontAsk", "auto"])
  await mode("haiku", pm);
await mode("haiku", "bypassPermissions", {
  allowDangerouslySkipPermissions: true,
});
await mode("haiku", "bypassPermissions"); // without the flag
await mode("sonnet", "auto");
run.log("rows", rows);

// Omitted permissionMode -> what is the starting mode?
const d0 = await go(run, "omitted", "Say hi.", { settingSources: [] });
console.log(
  "\nomitted permissionMode -> init.permissionMode =",
  d0.system?.permissionMode,
);

// live setPermissionMode
console.log("\n== live setPermissionMode");
const live: any[] = [];
const _d = await go(
  run,
  "live",
  "Say hi in two words.",
  {
    permissionMode: "default",
    canUseTool: async () => ({ behavior: "allow" }),
  },
  async (q, m: any) => {
    if (m.type === "system" && m.subtype === "init") {
      for (const target of [
        "acceptEdits",
        "auto",
        "bypassPermissions",
        "plan",
        "dontAsk",
        "default",
      ] as const) {
        try {
          live.push({ target, ret: await q.setPermissionMode(target) });
        } catch (e) {
          live.push({ target, err: (e as Error).message.slice(0, 200) });
        }
      }
    }
  },
);
console.log(j(live, 2000));
run.log("live", live);
run.finish();
process.exit(0);
