// session.abort(): mid-tool (running shell), and while a permission prompt is pending; plus rpc mode.set(plan) persistent.
import { startRun, withTimeout } from "../lib/run.ts";
import { MODEL, newClient, record, turn } from "./10-common.ts";

const run = startRun("copilot-14-cancel");
const client = await newClient();

async function abortCase(label: string, mode: "allow-all" | "manual") {
  console.log(`\n== ${label}`);
  let pending: ((r: any) => void) | undefined;
  let permSeen: any;
  const s = await client.createSession({
    model: MODEL,
    workingDirectory: run.workspace,
    permissions: {
      mode,
      onRequest: (req, inv) => {
        permSeen = { req: req.kind, inv: inv.requestId };
        run.log(`${label}:onRequest(pending)`, req);
        return new Promise((resolve) => {
          pending = resolve;
        });
      },
    },
  });
  const evs = record(run, s, label);
  const t0 = Date.now();
  let abortedAt = 0;
  const trigger = new Promise<void>((resolve) => {
    s.on((e) => {
      const hit =
        mode === "allow-all"
          ? e.type === "tool.execution_start" &&
            (e.data as any).toolName === "bash"
          : e.type === "permission.requested";
      if (hit && !abortedAt) {
        abortedAt = Date.now() - t0;
        setTimeout(async () => {
          run.log(`${label}:abort-call`, {});
          try {
            await s.abort();
          } catch (err) {
            run.log(`${label}:abort-err`, String(err));
          }
          resolve();
        }, 1500);
      }
    });
  });
  const done = new Promise<void>((resolve) => {
    const off = s.on((e) => {
      if (e.type === "session.idle") {
        off();
        resolve();
      }
    });
  });
  await s.send({
    prompt:
      "Run `sleep 45 && echo finished > fin.txt` using the shell tool, then say done.",
  });
  await withTimeout(trigger, 90_000, "trigger");
  const mark = evs.length;
  await withTimeout(done, 60_000, "idle after abort").catch((e) =>
    run.note(`${label}: ${e.message}`),
  );
  const after = evs.slice(mark - 1).map((e) => e.type);
  run.note(
    `${label}: abort at ${abortedAt}ms; permSeen=${JSON.stringify(permSeen)}; events after abort: ${after.join(",")}`,
  );
  for (const e of evs)
    if (
      [
        "abort",
        "tool.execution_complete",
        "permission.completed",
        "session.idle",
        "assistant.turn_end",
      ].includes(e.type)
    )
      run.note(`${label}: ${e.type} ${JSON.stringify(e.data).slice(0, 400)}`);
  if (pending) pending({ kind: "reject" }); // settle dangling handler
  // is the process still running / did file get written?
  await new Promise((r) => setTimeout(r, 3000));
  run.note(
    `${label}: fin.txt exists=${(await import("node:fs")).existsSync(`${run.workspace}/fin.txt`)}`,
  );
  // can the session take another turn?
  const t = await turn(s, "Say the word ok.", { timeoutMs: 90_000 }).catch(
    (e) => ({ text: `ERR ${e.message}` }),
  );
  run.note(`${label}: next turn reply=${JSON.stringify(t.text.slice(0, 80))}`);
  await s.disconnect();
}
await abortCase("abort-mid-tool", "allow-all");
await abortCase("abort-pending-permission", "manual");

// persistent session mode via RPC then a plain send
console.log("\n== rpc mode plan");
const s = await client.createSession({
  model: MODEL,
  workingDirectory: run.workspace,
  permissions: { mode: "manual", onRequest: () => ({ kind: "reject" }) },
  interaction: {
    onExitPlanModeRequest: (req) => {
      run.log("exitplan", req);
      return { approved: false, feedback: "stop here" };
    },
  },
});
const evs = record(run, s, "rpcplan");
// probe an unchanged-status quirk: set plan from fresh interactive
const r = await s.rpc.mode.set({ mode: "plan" });
run.note(
  `fresh mode.set(plan) → ${JSON.stringify(r)}; get → ${JSON.stringify(await s.rpc.mode.get())}`,
);
const t = await turn(
  s,
  "Plan adding a TODO.md file with two lines. Present the plan with exit_plan_mode.",
  { timeoutMs: 150_000 },
).catch((e) => ({ text: `ERR ${e.message}`, evs }));
run.note(
  `rpc plan turn reply=${JSON.stringify(t.text.slice(0, 200))}; types seen: ${[...new Set(evs.map((e) => e.type))].filter((x) => /plan|mode|todo/.test(x))}`,
);
for (const e of evs)
  if (/plan_changed|mode_changed/.test(e.type))
    run.note(`${e.type} ${JSON.stringify(e.data)}`);
await s.disconnect();
await client.stop();
run.finish();
process.exit(0);
