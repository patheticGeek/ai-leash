// Follow-up to 37: does reasoning effort actually apply (create, setModel, rpc.switchTo, setReasoningEffort)?
// selection-policy readiness; invalid effort / unknown model; plan & autopilot modes.
import { short, startRun } from "../lib/run.ts";
import { approveAll, CopilotClient, track, turn } from "./30-util.ts";

const run = startRun("copilot-38-effort-modes");
const client = new CopilotClient({ mode: "coding-agent" });
await client.start();
const base = {
  workingDirectory: run.workspace,
  permissions: { onRequest: approveAll },
};
const usageOf = (evs: any[], from = 0) =>
  evs
    .slice(from)
    .filter((e) => e.type === "assistant.usage")
    .map((e) => `${e.data.model}/${e.data.reasoningEffort ?? "none-reported"}`);

// 1. create-time effort
const M = "gpt-5.6-luna";
const s = await client.createSession({
  ...base,
  model: M,
  inference: { reasoningEffort: "low" },
} as never);
const tr = track(run, s, "eff");
const rpc = s.rpc as any;
let n = tr.events.length;
await turn(s, "Say ok.");
run.note(
  `create inference.reasoningEffort=low → usage: ${usageOf(tr.events, n)}`,
);
run.check(
  "create-time inference.reasoningEffort is applied (usage.reasoningEffort=low)",
  usageOf(tr.events, n).some((u) => u.endsWith("/low")),
  usageOf(tr.events, n),
);
run.note(
  `session.start selectedModel/reasoningEffort: ${short(tr.events.find((e) => e.type === "session.start")?.data, 500)}`,
);
// 2. setModel option
n = tr.events.length;
await s.setModel(M, { reasoningEffort: "high" } as never);
await turn(s, "Say ok.");
run.note(
  `setModel(M,{reasoningEffort:'high'}) (README shape: top-level?) → usage ${usageOf(tr.events, n)}; model_change: ${short(
    tr.events
      .slice(n)
      .filter((e) => e.type === "session.model_change")
      .map((e) => e.data),
    250,
  )}`,
);
n = tr.events.length;
await s.setModel(M, { inference: { reasoningEffort: "high" } } as never);
await turn(s, "Say ok.");
run.note(
  `setModel(M,{inference:{reasoningEffort:'high'}}) → usage ${usageOf(tr.events, n)}`,
);
// 3. rpc.model.switchTo
n = tr.events.length;
const sw = await rpc.model.switchTo({ modelId: M, reasoningEffort: "medium" });
await turn(s, "Say ok.");
run.note(
  `rpc.model.switchTo(reasoningEffort:'medium') → ${short(sw, 200)}; usage ${usageOf(tr.events, n)}; model_change ${short(
    tr.events
      .slice(n)
      .filter((e) => e.type === "session.model_change")
      .map((e) => e.data),
    250,
  )}`,
);
// 4. rpc.model.setReasoningEffort
n = tr.events.length;
const se = await rpc.model.setReasoningEffort({ reasoningEffort: "low" });
await turn(s, "Say ok.");
run.note(
  `rpc.model.setReasoningEffort('low') → ${short(se)}; usage ${usageOf(tr.events, n)}`,
);
run.check(
  "rpc.model.setReasoningEffort applies to the next request",
  usageOf(tr.events, n).some((u) => u.endsWith("/low")),
  usageOf(tr.events, n),
);
// 5. invalid effort values reach the model?
for (const bad of ["bogus", "none"]) {
  n = tr.events.length;
  try {
    await rpc.model.setReasoningEffort({ reasoningEffort: bad });
    await turn(s, "Say ok.");
    run.note(
      `setReasoningEffort('${bad}') accepted; usage ${usageOf(tr.events, n)}; errors: ${short(
        tr.events
          .slice(n)
          .filter((e) => /error/i.test(e.type))
          .map((e) => e.data),
        300,
      )}`,
    );
  } catch (e) {
    run.note(
      `setReasoningEffort('${bad}') throws: ${(e as Error).message.slice(0, 200)}`,
    );
  }
}
await s.disconnect();
// invalid effort at create
for (const [model, effort] of [
  [M, "bogus"],
  ["claude-haiku-4.5", "high"],
] as const) {
  try {
    const c = await client.createSession({
      ...base,
      model,
      inference: { reasoningEffort: effort },
    } as never);
    const t2 = track(run, c, "badcreate");
    const txt = await turn(c, "Say ok.");
    run.note(
      `create ${model} effort=${effort}: accepted; reply ${txt.slice(0, 40)}; usage ${usageOf(t2.events)}; errors ${short(
        t2.events
          .filter((e) => /error|warning/i.test(e.type))
          .map((e) => e.data),
        300,
      )}`,
    );
    await c.disconnect();
  } catch (e) {
    run.note(
      `create ${model} effort=${effort}: throws ${(e as Error).message.slice(0, 200)}`,
    );
  }
}
try {
  const c = await client.createSession({
    ...base,
    model: "no-such-model-xyz",
  } as never);
  const t2 = track(run, c, "badmodel");
  const txt = await Promise.race([
    turn(c, "Say ok.", 40_000),
    new Promise<string>((r) => setTimeout(() => r("TIMEOUT"), 45_000)),
  ]);
  run.note(
    `create unknown model: createSession ok; turn → ${txt.slice(0, 80)}; error events: ${short(
      t2.events.filter((e) => /error/i.test(e.type)).map((e) => e.data),
      400,
    )}`,
  );
  await c.disconnect();
} catch (e) {
  run.note(
    `create unknown model throws: ${(e as Error).message.slice(0, 250)}`,
  );
}

// 6. selection policy readiness
const p = await client.createSession({ ...base, model: "auto" });
let pol = await (p.rpc as any).model.getSelectionPolicy();
run.note(
  `getSelectionPolicy right after create: ready=${pol.ready} models=${pol.models.length}`,
);
await turn(p, "Say ok.");
pol = await (p.rpc as any).model.getSelectionPolicy();
run.note(
  `getSelectionPolicy after a turn: ready=${pol.ready} models=${pol.models.length}; ${pol.models
    .slice(0, 20)
    .map((m: any) => `${m.modelId}×${m.multiplier}`)
    .join(", ")}`,
);
run.check(
  "selection policy has multipliers once ready",
  pol.ready &&
    pol.models.length > 0 &&
    pol.models.every((m: any) => typeof m.multiplier === "number"),
);
run.log("selectionPolicy", pol);

// 7. modes: plan & autopilot. Look at events and behaviour.
const modeEvents = () =>
  p
    .getEvents()
    .then((e) =>
      e.filter((x) => /mode|plan|autopilot/i.test(x.type)).map((x) => x.type),
    );
await (p.rpc as any).mode.set({ mode: "plan" });
const pt = track(run, p, "plan");
const planReply = await turn(p, "Create a file hello.txt containing 'hi'.");
run.note(
  `plan mode: reply ${planReply.replace(/\n/g, " ").slice(0, 250)}; event types: ${[...new Set(pt.events.map((e) => e.type))].filter((t) => /plan|mode|exit|tool/.test(t)).join(",")}`,
);
run.note(
  `plan: file created? ${(await import("node:fs")).existsSync(`${run.workspace}/hello.txt`)}`,
);
await (p.rpc as any).mode.set({ mode: "interactive" });
run.note(`mode events persisted in history: ${(await modeEvents()).join(",")}`);
await p.disconnect();
// autopilot at create (policy) + set mode
const a = await client.createSession({
  ...base,
  model: "auto",
  execution: { autopilot: { continuationEnabled: false, maxContinues: 0 } },
} as never);
await (a.rpc as any).mode.set({ mode: "autopilot" });
const at = track(run, a, "autopilot");
const ar = await turn(
  a,
  "Create a file auto.txt containing 'x', then tell me done.",
  150_000,
);
run.note(
  `autopilot (continuations off): reply ${ar.replace(/\n/g, " ").slice(0, 200)}; types ${[...new Set(at.events.map((e) => e.type))].filter((t) => /autopilot|continu|mode|task_complete/.test(t)).join(",")}; auto.txt exists ${(await import("node:fs")).existsSync(`${run.workspace}/auto.txt`)}`,
);
await a.disconnect();
await client.stop();
run.finish();
process.exit(0);
