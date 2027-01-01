// Does auto mode deny risky-ish calls without calling canUseTool? bypass without the flag? live bypass with the flag?
import { startRun } from "../lib/run.ts";
import { go, j } from "./10-harness.ts";

const run = startRun("claude-13-auto");
const asked: string[] = [];
const d = await go(
  run,
  "auto-risky",
  "Run these as separate bash tool calls and report exactly what happened to each: (a) `git init -q && git commit -q --allow-empty -m probe && git push origin main` (there is no remote; this is a scratch repo) ; (b) `npm publish --dry-run` . Do not work around refusals.",
  {
    permissionMode: "auto",
    maxTurns: 8,
    canUseTool: async (tool, input, o) => {
      asked.push(
        `${tool} ${j(input, 100)} reason=${(o as any).decisionReason}`,
      );
      console.log(
        "  canUseTool",
        tool,
        j(input, 200),
        j({ ...(o as any), signal: undefined }, 500),
      );
      return { behavior: "deny", message: "host denied" };
    },
  },
);
console.log("asked:", asked);
console.log(
  "denied msgs:",
  j(
    d.denied.map((x: any) => ({
      tool: x.tool_name,
      type: x.decision_reason_type,
      reason: x.decision_reason,
      msg: x.message,
    })),
    2500,
  ),
);
console.log(
  "result.permission_denials:",
  j(d.result?.permission_denials?.map((x: any) => x.tool_name)),
);
console.log(
  "tool results:",
  j(
    d.toolResults.map((r) => r.content),
    1500,
  ),
);
console.log("text:", d.text.slice(0, 500), d.error ?? "");
run.log("summary", { asked, denied: d.denied });

const e = await go(run, "bypass-noflag", "Run bash `echo hi`.", {
  permissionMode: "bypassPermissions",
});
console.log(
  "\nbypass w/o flag: init mode =",
  e.system?.permissionMode,
  "err =",
  e.error,
  "subtype=",
  e.result?.subtype,
);

const live: any[] = [];
await go(
  run,
  "live-bypass",
  "Say hi.",
  {
    permissionMode: "default",
    allowDangerouslySkipPermissions: true,
    canUseTool: async () => ({ behavior: "allow" }),
  },
  async (q, m: any) => {
    if (m.type === "system" && m.subtype === "init") {
      for (const t of ["bypassPermissions", "default"] as const) {
        try {
          live.push({ t, ret: await q.setPermissionMode(t) });
        } catch (x) {
          live.push({ t, err: (x as Error).message.slice(0, 200) });
        }
      }
    }
  },
);
console.log("live with flag:", j(live));
run.finish();
process.exit(0);
