// Does an allow + updatedPermissions(session) rule suppress the next identical ask?
import { startRun } from "../lib/run.ts";
import { go, j } from "./10-harness.ts";

const run = startRun("claude-17-session-rule");

async function trial(
  name: string,
  prompt: string,
  mk: (sugg: any[] | undefined) => any[] | undefined,
) {
  let asks = 0;
  const seen: string[] = [];
  const d = await go(run, name, prompt, {
    permissionMode: "default",
    canUseTool: async (tool, input, o) => {
      asks++;
      seen.push(`${tool} ${j(input, 120)}`);
      const up = mk((o as any).suggestions);
      console.log(
        `  [${name}] ask#${asks} ${tool} ${j(input, 120)} -> updatedPermissions=${j(up, 300)}`,
      );
      return { behavior: "allow", updatedPermissions: up };
    },
  });
  console.log(
    `  [${name}] asks=${asks} tools=${d.toolUses.map((t) => t.name)} err=${d.error ?? ""}`,
  );
  return asks;
}
const sessionRule = (cmd: string) => () => [
  {
    type: "addRules",
    rules: [{ toolName: "Bash", ruleContent: cmd }],
    behavior: "allow",
    destination: "session",
  },
];

const a1 = await trial(
  "bash-exact-session",
  "Run bash `touch same.txt` and then run bash `touch same.txt` again (identical command, twice, two separate tool calls). Then say done.",
  sessionRule("touch same.txt"),
);
run.check(
  "session addRules (exact) suppresses 2nd identical Bash ask",
  a1 === 1,
  a1,
);
const a2 = await trial(
  "bash-prefix-session",
  "Run bash `touch p1.txt`, then bash `touch p2.txt` (separate calls). Then say done.",
  sessionRule("touch:*"),
);
run.check(
  "session addRules prefix 'echo:*' suppresses the 2nd ask",
  a2 === 1,
  a2,
);
const a3 = await trial(
  "write-setMode-suggestion",
  "Use Write to create w1.txt with 'a', then Write to create w2.txt with 'b'. Then say done.",
  (s) => s?.map((x: any) => ({ ...x })),
);
run.check(
  "echoing the suggestions (setMode acceptEdits, session) suppresses 2nd Write ask",
  a3 === 1,
  a3,
);
const a4 = await trial(
  "bash-suggestions-as-is",
  "Run bash `touch same.txt` twice (two separate tool calls). Say done.",
  (s) => s,
);
run.note(
  `echoing Bash suggestions verbatim (localSettings rule + session addDirectories): asks=${a4}`,
);
run.finish();
process.exit(0);
