// Models: listModels, selection policy (multiplier), setModel/effort, model_change, which model ran; agent modes.
import { short, startRun } from "../lib/run.ts";
import { approveAll, CopilotClient, track, turn } from "./30-util.ts";

const run = startRun("copilot-37-models-modes");
let t = Date.now();
const client = new CopilotClient({ mode: "coding-agent" });
await client.start();
const tStart = Date.now() - t;
t = Date.now();
const models = await client.listModels();
const tList = Date.now() - t;
t = Date.now();
await client.listModels();
const tList2 = Date.now() - t;
run.note(
  `start() ${tStart}ms; first listModels() ${tList}ms (no session exists); second ${tList2}ms; ${models.length} models`,
);
run.check("listModels() works before any session", models.length > 0);
const billingKeys = [
  ...new Set(models.flatMap((m) => Object.keys((m.billing ?? {}) as object))),
];
run.note(`ModelInfo.billing keys across models: ${billingKeys.join(",")}`);
run.check(
  "listModels().billing has a 'multiplier' field",
  models.some((m) => (m.billing as any)?.multiplier !== undefined),
  billingKeys,
);
run.note(
  `ModelInfo top-level keys: ${[...new Set(models.flatMap((m) => Object.keys(m)))].join(",")}`,
);
run.note(
  `per-model: ${models.map((m) => `${m.id}[eff=${(m.supportedReasoningEfforts ?? []).join("/") || "-"} def=${m.defaultReasoningEffort ?? "-"} policy=${m.policy?.state ?? "-"} vision=${(m.capabilities as any)?.supports?.vision ?? "-"} ctx=${(m.capabilities as any)?.limits?.max_context_window_tokens}]`).join("; ")}`,
);

const s = await client.createSession({
  model: "auto",
  workingDirectory: run.workspace,
  permissions: { onRequest: approveAll },
});
const tr = track(run, s, "s");
const rpc = s.rpc as any;
const pol = await rpc.model.getSelectionPolicy();
run.log("selectionPolicy", pol);
run.note(
  `getSelectionPolicy: ready=${pol.ready}; ${pol.models.map((m: any) => `${m.modelId}×${m.multiplier}${m.needsEnablement ? "(needs enablement)" : ""}[${(m.reasoningEfforts ?? []).join("/")}]${m.contextTiers ? `ctx=${m.contextTiers.map((c: any) => c.value).join("/")}` : ""}`).join(", ")}`,
);
run.check(
  "getSelectionPolicy provides premium multiplier per model",
  pol.models.every((m: any) => typeof m.multiplier === "number"),
);
const ml = await rpc.model.list();
run.note(
  `session.rpc.model.list keys: ${Object.keys(ml)}; first non-auto billing: ${short(ml.list[1]?.billing, 300)}; auto billing: ${short(ml.list[0]?.billing)}; modelPriceCategories sample ${short(ml.modelPriceCategories?.slice(0, 2), 200)}; auto meta ${short(ml.auto, 300)}`,
);
run.log("rpc.model.list", ml);

// which model ran under auto
await turn(s, "Say ok.");
const usage = tr.events.filter((e) => e.type === "assistant.usage");
run.note(
  `auto → assistant.usage.data.model = ${short(usage.map((e) => (e.data as any).model))}; keys: ${Object.keys((usage[0]?.data ?? {}) as object).join(",")}`,
);
run.note(
  `auto → session.model_change events: ${short(
    tr.events
      .filter((e) => e.type === "session.model_change")
      .map((e) => e.data),
    400,
  )}`,
);
run.note(
  `auto → tools_updated.model: ${short(tr.events.filter((e) => e.type === "session.tools_updated").map((e) => (e.data as any).model))}; start event: ${short(tr.events.find((e) => e.type === "session.start")?.data as any, 400)}`,
);
run.note(`model.getCurrent: ${short(await rpc.model.getCurrent())}`);
run.check(
  "auto: assistant.usage.model is a concrete model id (not 'auto')",
  usage.length > 0 &&
    usage.every(
      (e) => (e.data as any).model && (e.data as any).model !== "auto",
    ),
  usage.map((e) => (e.data as any).model),
);
const kinds = tr.events
  .filter((e) => /fusion|auto/i.test(e.type))
  .map((e) => e.type);
run.note(`auto/fusion-related events seen: ${kinds.join(",") || "(none)"}`);

// setModel with effort
const eff = models.filter(
  (m) => m.supportedReasoningEfforts?.length && m.policy?.state !== "disabled",
);
const cand = eff.find((m) => m.id.startsWith("gpt-5")) ?? eff[0];
const noEff = models.find(
  (m) => m.id !== "auto" && !m.supportedReasoningEfforts?.length,
);
run.note(
  `effort-capable model: ${cand?.id} [${cand?.supportedReasoningEfforts}] default ${cand?.defaultReasoningEffort}; no-effort model: ${noEff?.id}`,
);
const mark = tr.events.length;
const r1 = await (s as any).switchModel(cand?.id, {
  inference: { reasoningEffort: cand?.supportedReasoningEfforts?.[0] },
});
run.note(
  `switchModel(${cand?.id}, effort ${cand?.supportedReasoningEfforts?.[0]}) → ${short(r1)}`,
);
const mc = tr.events
  .slice(mark)
  .filter((e) => e.type === "session.model_change");
run.note(
  `session.model_change after switch: ${short(
    mc.map((e) => e.data),
    500,
  )}`,
);
run.check(
  "setModel with reasoningEffort emits session.model_change",
  mc.length > 0,
);
const _a1 = await turn(s, "Say ok.");
const u2 = tr.events
  .slice(mark)
  .filter((e) => e.type === "assistant.usage")
  .map(
    (e) => `${(e.data as any).model}/${(e.data as any).reasoningEffort ?? "?"}`,
  );
run.note(
  `next-turn usage model/effort: ${u2.join(",")}; getCurrent: ${short(await rpc.model.getCurrent())}`,
);
// invalid effort
for (const bad of ["bogus", "max"]) {
  try {
    const r = await (s as any).switchModel(cand?.id, {
      inference: { reasoningEffort: bad },
    });
    run.note(
      `invalid effort '${bad}' on ${cand?.id}: NO throw → ${short(r)}; getCurrent ${short(await rpc.model.getCurrent())}`,
    );
  } catch (e) {
    run.note(
      `invalid effort '${bad}' on ${cand?.id}: throws ${(e as Error).name}: ${(e as Error).message.slice(0, 200)}`,
    );
  }
}
try {
  const r = await rpc.model.setReasoningEffort({ reasoningEffort: "bogus" });
  run.note(`rpc.model.setReasoningEffort('bogus') → ${short(r)}`);
} catch (e) {
  run.note(
    `rpc.model.setReasoningEffort('bogus') throws: ${(e as Error).message.slice(0, 200)}`,
  );
}
if (noEff) {
  try {
    const r = await (s as any).switchModel(noEff.id, {
      inference: { reasoningEffort: "high" },
    });
    run.note(
      `effort 'high' on no-effort model ${noEff.id}: NO throw → ${short(r)}`,
    );
  } catch (e) {
    run.note(
      `effort on no-effort model throws: ${(e as Error).message.slice(0, 200)}`,
    );
  }
}
try {
  const r = await (s as any).switchModel("no-such-model-xyz");
  run.note(`unknown model → ${short(r)}`);
} catch (e) {
  run.note(
    `unknown model throws: ${(e as Error).name}: ${(e as Error).message.slice(0, 200)}`,
  );
}
// switch mid-conversation (history exists)
const r3 = await (s as any).switchModel("claude-haiku-5.5");
run.note(`switchModel(claude-haiku-5.5) mid-conversation → ${short(r3)}`);
const r4 = await (s as any).switchModel("auto");
run.note(`switchModel(auto) → ${short(r4)}`);

// Agent modes
run.note(`mode.get: ${short(await rpc.mode.get())}`);
for (const mode of ["plan", "autopilot", "interactive"]) {
  try {
    const r = await rpc.mode.set({ mode });
    run.note(
      `mode.set(${mode}) → ${short(r, 300)}; mode.get → ${short(await rpc.mode.get())}`,
    );
  } catch (e) {
    run.note(`mode.set(${mode}) throws: ${(e as Error).message.slice(0, 200)}`);
  }
}
const modeEvents = tr.events
  .filter((e) => /mode/i.test(e.type) && e.type !== "session.model_change")
  .map((e) => `${e.type}:${short(e.data, 150)}`);
run.note(`mode-related events: ${modeEvents.join(" | ")}`);
const sc = (s as any).capabilities;
run.note(`session.capabilities: ${short(sc, 400)}`);
await s.disconnect();

// autopilot-related options at create time
const types = (await import("node:fs")).readFileSync(
  new URL(
    "../../node_modules/@microsoft/copilot-sdk/dist/types.d.ts",
    import.meta.url,
  ),
  "utf8",
);
const i = types.indexOf("export interface SessionInteractionOptions");
run.note(
  `SessionInteractionOptions: ${types
    .slice(i, i + 2400)
    .split("\n")
    .filter((l) => /^\s+\w+\??:|\*\s+@/.test(l))
    .join(" ")}`,
);
const p = await client.createSession({
  model: "auto",
  workingDirectory: run.workspace,
  permissions: { onRequest: approveAll },
  interaction: {},
} as never);
await p.disconnect();
await client.stop();
run.finish();
process.exit(0);
