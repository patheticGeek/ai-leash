// Plan mode: agentMode:'plan' on send, session.rpc.mode.set, exit_plan_mode handler, plan/todo events.
import { startRun } from "../lib/run.ts";
import { MODEL, newClient, record, turn, types } from "./10-common.ts";

const run = startRun("copilot-12-plan-mode");
const client = await newClient();
const exitReqs: any[] = [];
let exitAnswer: any = {
  approved: true,
  selectedAction: undefined as string | undefined,
};
const s = await client.createSession({
  model: MODEL,
  workingDirectory: run.workspace,
  permissions: {
    mode: "manual",
    onRequest: (r) => {
      run.log("onRequest", r);
      return { kind: "approve-once" };
    },
  },
  interaction: {
    onExitPlanModeRequest: (req, inv) => {
      exitReqs.push(req);
      const ans = {
        ...exitAnswer,
        ...(exitAnswer.selectedAction === undefined && {
          selectedAction: req.recommendedAction,
        }),
      };
      run.log("onExitPlanModeRequest", { req, inv, ans });
      return ans;
    },
  },
});
const evs = record(run, s, "s");
run.note(`initial mode ${JSON.stringify(await s.rpc.mode.get())}`);
run.log("capabilities", s.capabilities);

const PLAN =
  "Plan how to add a file CHANGELOG.md with three bullet entries to this project. Write the plan, then call exit_plan_mode to present it. Do not create CHANGELOG.md yet.";
console.log("\n== A: send with agentMode plan");
let t = await turn(s, PLAN, { agentMode: "plan", timeoutMs: 170_000 }).catch(
  (e) => ({ text: `ERR ${e.message}`, evs }),
);
run.note(`A reply=${JSON.stringify(t.text.slice(0, 300))}`);
run.note(
  `A handler calls=${exitReqs.length}; mode now ${JSON.stringify(await s.rpc.mode.get())}`,
);
const kinds = (n: string) => evs.filter((e) => e.type === n).map((e) => e.data);
for (const n of [
  "session.mode_changed",
  "session.plan_changed",
  "session.todos_changed",
  "exit_plan_mode.requested",
  "exit_plan_mode.completed",
])
  run.note(`${n}: ${JSON.stringify(kinds(n)).slice(0, 600)}`);
run.note(
  `files in workspace: ${JSON.stringify(await import("node:fs").then((m) => m.readdirSync(run.workspace)))}`,
);

console.log("\n== B: rpc mode set to plan, then back");
try {
  const r1 = await s.rpc.mode.set({ mode: "plan" } as any);
  run.note(`mode.set(plan) → ${JSON.stringify(r1)}`);
  const r2 = await s.rpc.mode.set({ mode: "interactive" } as any);
  run.note(`mode.set(interactive) → ${JSON.stringify(r2)}`);
} catch (e) {
  run.note(`mode.set threw ${(e as Error).message}`);
}
try {
  run.note(
    `plan.read → ${JSON.stringify(await (s.rpc as any).plan.read()).slice(0, 600)}`,
  );
} catch (e) {
  run.note(`plan.read threw ${(e as Error).message}`);
}
try {
  run.note(
    `readSqlTodos → ${JSON.stringify(await (s.rpc as any).plan.readSqlTodosWithDependencies()).slice(0, 600)}`,
  );
} catch (e) {
  run.note(`todos threw ${(e as Error).message}`);
}

console.log("\n== C: reject plan with feedback");
exitReqs.length = 0;
exitAnswer = {
  approved: false,
  feedback: "PROBE-FEEDBACK: make it exactly two bullets",
  selectedAction: "exit_only",
};
t = await turn(s, PLAN, { agentMode: "plan", timeoutMs: 170_000 }).catch(
  (e) => ({ text: `ERR ${e.message}`, evs }),
);
run.note(
  `C reply=${JSON.stringify(t.text.slice(0, 300))}; handler calls=${exitReqs.length}`,
);
run.note(
  `C event types: ${[...new Set(types(t.evs))].filter((x) => /plan|mode|todo/.test(x))}`,
);
run.log("exitReqs", exitReqs);
await s.disconnect();
await client.stop();
run.finish();
process.exit(0);
