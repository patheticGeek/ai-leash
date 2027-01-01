// interrupt() during a running Bash tool; plus PermissionRequest-hook vs slow canUseTool race.
import { startRun } from "../lib/run.ts";
import { go, j } from "./10-harness.ts";

const run = startRun("claude-18-interrupt");

console.log("== interrupt during Bash sleep");
let t0 = 0,
  tInt = 0,
  interrupted: any;
const after: string[] = [];
const d = await go(
  run,
  "interrupt",
  'Run exactly this bash command and report its output: python3 -c "import time; time.sleep(40); print(1)"',
  {
    permissionMode: "bypassPermissions",
    allowDangerouslySkipPermissions: true,
    maxTurns: 5,
  },
  async (q, m: any) => {
    const stamp = `${Date.now() - t0}ms ${m.type}${m.subtype ? `.${m.subtype}` : ""}`;
    if (!t0) t0 = Date.now();
    if (tInt)
      after.push(
        stamp +
          (m.type === "user"
            ? ` ${j(m.message?.content, 300)}`
            : m.type === "result"
              ? ` ${j({ subtype: m.subtype, is_error: m.is_error, stop_reason: m.stop_reason, terminal_reason: m.terminal_reason, result: m.result, denials: m.permission_denials }, 400)}`
              : ""),
      );
    if (
      m.type === "assistant" &&
      !tInt &&
      m.message.content.some(
        (b: any) => b.type === "tool_use" && b.name === "Bash",
      )
    ) {
      await new Promise((r) => setTimeout(r, 3000));
      tInt = Date.now();
      interrupted = await q.interrupt();
      console.log(
        `  interrupt() returned ${j(interrupted)} after ${Date.now() - tInt}ms`,
      );
    }
  },
);
console.log(`  messages after interrupt():\n   ${after.join("\n   ")}`);
console.log(
  "  total wall ms:",
  Date.now() - t0,
  "(sleep was 40s)",
  "error=",
  d.error,
);
console.log(
  "  tool results:",
  j(
    d.toolResults.map((r) => ({ c: r.content, e: r.is_error })),
    600,
  ),
);
run.check(
  "interrupt returns promptly and the turn ends well before the 40s sleep",
  Date.now() - t0 < 30000,
  Date.now() - t0,
);

console.log(
  "\n== PermissionRequest hook (immediate allow) vs slow canUseTool (deny after 2s)",
);
const order: string[] = [];
const d2 = await go(
  run,
  "hook-race",
  "Run bash `touch race.txt` and say done.",
  {
    permissionMode: "default",
    hooks: {
      PermissionRequest: [
        {
          hooks: [
            async () => {
              order.push("hook-fired");
              return {
                hookSpecificOutput: {
                  hookEventName: "PermissionRequest",
                  decision: { behavior: "allow" },
                },
              };
            },
          ],
        },
      ],
    },
    canUseTool: async () => {
      order.push("canUseTool-start");
      await new Promise((r) => setTimeout(r, 2000));
      order.push("canUseTool-deny");
      return { behavior: "deny", message: "slow deny" };
    },
  },
);
console.log(
  "  order:",
  order,
  "results:",
  j(
    d2.toolResults.map((r) => ({ c: r.content, e: r.is_error })),
    300,
  ),
);
run.finish();
process.exit(0);
