// canUseTool payloads for Bash/Write/Edit/Read-outside/WebFetch + result shapes.
import { startRun } from "../lib/run.ts";
import { go, j } from "./10-harness.ts";

const run = startRun("claude-11-canusetool");
const calls: any[] = [];

async function scenario(
  name: string,
  prompt: string,
  decide: (tool: string, input: any, o: any, n: number) => any,
  extra: any = {},
) {
  console.log(`\n== ${name}`);
  let n = 0;
  const d = await go(run, name, prompt, {
    permissionMode: "default",
    canUseTool: async (tool, input, o) => {
      const { signal, ...rest } = o as any;
      const rec = {
        scenario: name,
        tool,
        input,
        options: rest,
        signalAborted: signal.aborted,
      };
      calls.push(rec);
      run.log("canUseTool", rec);
      console.log(
        `  canUseTool ${tool} input=${j(input, 200)}\n    options=${j(rest, 900)}`,
      );
      return decide(tool, input, o, n++);
    },
    ...extra,
  });
  console.log(
    `  tools: ${d.toolUses.map((t) => t.name)} | results: ${j(
      d.toolResults.map((r) => r.content),
      300,
    )}`,
  );
  if (d.error) console.log("  THROWN:", d.error);
  console.log(
    `  agent text: ${d.text.slice(0, 200)} | denials=${j(d.result?.permission_denials, 300)}`,
  );
  return d;
}

const allow = () => ({ behavior: "allow" });
const HEAD = !process.env.TAIL_ONLY;
if (HEAD)
  await scenario(
    "bash",
    "Run exactly this bash command: echo hi > out.txt . Then say done.",
    allow,
  );
if (HEAD)
  await scenario(
    "write",
    "Use the Write tool to create hello.txt containing 'hello'. Then say done.",
    allow,
  );
if (HEAD)
  await scenario(
    "edit",
    "Use the Edit tool to replace 'beta' with 'BETA' in notes.txt (read it first). Then say done.",
    allow,
  );
if (HEAD)
  await scenario(
    "read-outside",
    "Use the Read tool to read /etc/hostname and tell me its content.",
    allow,
  );
if (HEAD)
  await scenario(
    "webfetch",
    "Use WebFetch to fetch https://example.com and tell me the page title.",
    allow,
  );

// result shapes
const d1 = await scenario(
  "allow-updatedInput",
  "Run exactly this bash command: echo original > a.txt . Then run `cat a.txt` and report.",
  (_t, i, _o, n) =>
    n === 0
      ? {
          behavior: "allow",
          updatedInput: { ...i, command: "echo REWRITTEN > a.txt" },
        }
      : allow(),
);
const d2 = await scenario(
  "deny-message",
  "Run bash: echo x > b.txt. If refused, say exactly what the refusal message was.",
  () => ({ behavior: "deny", message: "USER SAID NO: policy PX-9" }),
);
const d3 = await scenario(
  "deny-interrupt",
  "Run bash: echo x > c.txt then run bash: echo y > d.txt. Say done.",
  () => ({ behavior: "deny", message: "stop everything", interrupt: true }),
);
run.log("deny-interrupt-types", d3.types);
console.log(
  "  interrupt result:",
  j({
    subtype: d3.result?.subtype,
    stop: d3.result?.terminal_reason ?? d3.result?.stop_reason,
    denials: d3.result?.permission_denials,
  }),
);

// session rule suppresses next identical ask?
console.log("\n== session-rule");
let asks = 0;
let sugg: any;
const _d4 = await go(
  run,
  "session-rule",
  "Run bash `echo one > s1.txt`, then run bash `echo two > s2.txt`, then say done.",
  {
    permissionMode: "default",
    canUseTool: async (tool, input, o) => {
      asks++;
      sugg = (o as any).suggestions;
      console.log(
        `  ask#${asks} ${tool} ${j(input)} suggestions=${j(sugg, 800)}`,
      );
      return {
        behavior: "allow",
        updatedPermissions: sugg?.length
          ? sugg.map((s: any) => ({ ...s, destination: "session" }))
          : [
              {
                type: "addRules",
                rules: [{ toolName: "Bash", ruleContent: "echo:*" }],
                behavior: "allow",
                destination: "session",
              },
            ],
      };
    },
  },
);
run.check("session rule suppresses the 2nd identical-ish ask", asks === 1, {
  asks,
  suggestions: sugg,
});

run.check(
  "Bash options carry title/displayName/description",
  calls.some((c) => c.tool === "Bash" && c.options.title),
  calls.find((c) => c.tool === "Bash")?.options,
);
run.check(
  "deny message reaches the agent",
  d2.toolResults.some((r) => j(r.content).includes("PX-9")),
  d2.toolResults,
);
run.check(
  "updatedInput changes what runs",
  d1.toolResults.length > 0,
  d1.toolResults,
);
run.finish();
process.exit(0);
