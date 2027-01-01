// Hooks: PreToolUse deny, PermissionRequest (allow/deny/precedence vs canUseTool), Notification payloads.
import { startRun } from "../lib/run.ts";
import { go, j } from "./10-harness.ts";

const run = startRun("claude-16-hooks");
const P = "Run bash `touch hk.txt`, then say done.";

function mk(
  log: any[],
  overrides: Partial<Record<string, (i: any) => any>> = {},
) {
  const ev = [
    "PreToolUse",
    "PostToolUse",
    "PermissionRequest",
    "PermissionDenied",
    "Notification",
    "Elicitation",
    "Stop",
  ] as const;
  const hooks: any = {};
  for (const e of ev)
    hooks[e] = [
      {
        hooks: [
          async (input: any, id: any) => {
            log.push({ e, input, id });
            console.log(`  HOOK ${e} ${j(input, 700)}`);
            return overrides[e]?.(input) ?? {};
          },
        ],
      },
    ];
  return hooks;
}

async function trial(
  name: string,
  overrides: any,
  canUse: "allow" | "deny" = "allow",
) {
  console.log(`\n== ${name}`);
  const log: any[] = [];
  let asked = 0;
  const d = await go(run, name, P, {
    permissionMode: "default",
    hooks: mk(log, overrides),
    canUseTool: async (t, i) => {
      asked++;
      console.log("  canUseTool", t, j(i, 120));
      return canUse === "allow"
        ? { behavior: "allow" }
        : { behavior: "deny", message: "denied by canUseTool" };
    },
  });
  console.log(
    `  hook events: ${log.map((l) => l.e)} | canUseTool calls=${asked} | tool results=${j(
      d.toolResults.map((r) => ({ c: r.content, e: r.is_error })),
      500,
    )} | denials=${j(d.result?.permission_denials?.map((x: any) => x.tool_name))} | ${d.error ?? ""}`,
  );
  return { log, asked, d };
}
const base = await trial("baseline-observe", {});
const pre = await trial("pretooluse-deny", {
  PreToolUse: () => ({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: "blocked by PreToolUse hook",
    },
  }),
});
run.check("PreToolUse deny prevents canUseTool and the tool", pre.asked === 0, {
  asked: pre.asked,
  res: pre.d.toolResults.map((r) => r.content),
});
const prAllow = await trial(
  "permissionrequest-allow",
  {
    PermissionRequest: () => ({
      hookSpecificOutput: {
        hookEventName: "PermissionRequest",
        decision: { behavior: "allow" },
      },
    }),
  },
  "deny",
);
run.check(
  "PermissionRequest hook allow preempts canUseTool",
  prAllow.asked === 0,
  { asked: prAllow.asked },
);
const prDeny = await trial(
  "permissionrequest-deny",
  {
    PermissionRequest: () => ({
      hookSpecificOutput: {
        hookEventName: "PermissionRequest",
        decision: { behavior: "deny", message: "hook says no" },
      },
    }),
  },
  "allow",
);
run.check(
  "PermissionRequest hook deny preempts canUseTool",
  prDeny.asked === 0,
  { asked: prDeny.asked },
);
run.note(
  `Notification hook events in baseline: ${j(base.log.filter((l) => l.e === "Notification").map((l) => l.input))}`,
);
run.finish();
process.exit(0);
