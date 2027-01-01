// System prompt: customize mode sections, live update, resume with a new systemMessage.

import type { SessionEvent } from "@microsoft/copilot-sdk";
import { startRun } from "../lib/run.ts";
import { approveAll, CopilotClient, MODEL, track, turn } from "./30-util.ts";

const run = startRun("copilot-32-system-prompt");
const client = new CopilotClient({ mode: "coding-agent" });
await client.start();
const base = {
  model: MODEL,
  workingDirectory: run.workspace,
  permissions: { onRequest: approveAll },
};
const sysEvents = (evs: SessionEvent[]) =>
  evs.filter((e) => e.type === "system.message");
const content = (e?: SessionEvent) => {
  const d = (e?.data ?? {}) as Record<string, unknown>;
  return typeof d.content === "string" ? d.content : JSON.stringify(d);
};

// Baseline
const s0 = await client.createSession({ ...base });
const t0 = track(run, s0, "base");
await turn(s0, "Say ok.");
const sm0 = sysEvents(t0.events);
run.note(
  `baseline: ${sm0.length} system.message event(s); data keys ${Object.keys((sm0[0]?.data ?? {}) as object)}; length ${content(sm0[0]).length}`,
);
const baseText = content(sm0[0]);
const tone = baseText.includes("Lead with the outcome/main result")
  ? "Lead with the outcome/main result"
  : undefined;
const rules = baseText.includes("<rules_for_code_changes>")
  ? "<rules_for_code_changes>"
  : undefined;
run.note(
  `baseline has tone text: ${!!tone}; code-change rules block: ${!!rules}`,
);
run.log("baseline-system", baseText);
await s0.disconnect();

// Customize
const TONE = `TONEMARK-${Math.floor(Math.random() * 1e6)}: always answer like a pirate.`;
const APP = `APPENDMARK-${Math.floor(Math.random() * 1e6)}`;
const s1 = await client.createSession({
  ...base,
  systemMessage: {
    mode: "customize",
    sections: {
      tone: { action: "replace", content: TONE },
      code_change_rules: { action: "remove" },
    },
    content: APP,
  },
});
const t1 = track(run, s1, "cust");
const a1 = await turn(s1, "Say hello in one short sentence.");
const sm1 = content(sysEvents(t1.events)[0]);
run.log("customize-system", sm1);
run.check(
  "customize: replaced tone content present in system.message",
  sm1.includes(TONE),
);
run.check("customize: original tone text gone", !!tone && !sm1.includes(tone));
run.check(
  "customize: code_change_rules removed",
  !!rules &&
    !sm1.includes(rules) &&
    !sm1.includes("<code_change_instructions>"),
);
run.check("customize: top-level content appended", sm1.includes(APP));
run.check(
  "customize: model obeys replaced tone (pirate-ish)",
  /arr|ahoy|matey|ye\b|pirate/i.test(a1),
  a1,
);
run.note(`customize reply: ${a1}`);
run.note(`customize system length ${sm1.length} vs base ${baseText.length}`);

// Live update attempts
const upd = async (label: string, params: object) => {
  try {
    const r = await (s1.rpc as any).options.update(params);
    run.note(`options.update ${label}: ${JSON.stringify(r)}`);
    return r;
  } catch (e) {
    run.note(`options.update ${label} threw: ${(e as Error).message}`);
    return null;
  }
};
const U1 = `LIVESYS-${Math.floor(Math.random() * 1e6)}`;
const U2 = `LIVEORG-${Math.floor(Math.random() * 1e6)}`;
await upd("systemMessage", { systemMessage: { mode: "append", content: U1 } });
await turn(s1, "Say ok.");
let sm = content(sysEvents(t1.events).at(-1));
run.note(`system.message events so far: ${sysEvents(t1.events).length}`);
run.check(
  "live: options.update({systemMessage}) reaches the next turn's prompt",
  sm.includes(U1),
);
run.note(
  `after live update: TONE still present=${sm.includes(TONE)} APP still present=${sm.includes(APP)} (replace vs merge)`,
);
await upd("instructions.organizationText", {
  instructions: { organizationText: U2 },
});
await turn(s1, "Say ok.");
sm = content(sysEvents(t1.events).at(-1));
run.note(`system.message events so far: ${sysEvents(t1.events).length}`);
run.check(
  "live: options.update({instructions.organizationText}) reaches next turn's prompt",
  sm.includes(U2),
);
await s1.disconnect();

// Clean resume-persistence test (no live update involved)
const TONE0 = `TONE0MARK-${Math.floor(Math.random() * 1e6)}`;
const APP0 = `APP0MARK-${Math.floor(Math.random() * 1e6)}`;
const sp = await client.createSession({
  ...base,
  systemMessage: {
    mode: "customize",
    sections: { tone: { action: "replace", content: TONE0 } },
    content: APP0,
  },
});
await turn(sp, "Say ok.");
const id = sp.sessionId;
await sp.disconnect();
const rp = await client.resumeSession(id, {
  workingDirectory: run.workspace,
  permissions: { onRequest: approveAll },
});
const trp = track(run, rp, "resumePersist");
await turn(rp, "Say ok.");
const smp = content(sysEvents(trp.events).at(-1));
run.check(
  "clean resume without systemMessage keeps customize TONE0",
  smp.includes(TONE0),
);
run.check("clean resume without systemMessage keeps APP0", smp.includes(APP0));
await rp.disconnect();

// Append-mode persistence across a COLD resume (new client); check the prompt itself, not the model's memory
const APP3 = `APPCOLD-${Math.floor(Math.random() * 1e6)}`;
const sc = await client.createSession({
  ...base,
  systemMessage: { mode: "append", content: `Remember token ${APP3}.` },
});
await turn(sc, "Say ok.");
const idc = sc.sessionId;
await sc.disconnect();
await client.stop();
const client2 = new CopilotClient({ mode: "coding-agent" });
await client2.start();
const rc = await client2.resumeSession(idc, {
  workingDirectory: run.workspace,
  permissions: { onRequest: approveAll },
});
const trc = track(run, rc, "resumeCold");
await turn(rc, "Say ok.");
run.check(
  "cold resume (new client) without systemMessage keeps append content in system.message",
  content(sysEvents(trc.events).at(-1)).includes(APP3),
);
await rc.disconnect();
await client2.stop();
await client.start();

// Resume with NEW systemMessage (append)
const NEW = `RESUMEMARK-${Math.floor(Math.random() * 1e6)}`;
const r1 = await client.resumeSession(id, {
  workingDirectory: run.workspace,
  permissions: { onRequest: approveAll },
  systemMessage: { mode: "append", content: NEW },
});
const tr = track(run, r1, "resumeNew");
await turn(r1, "Say ok.");
const smr = content(sysEvents(tr.events).at(-1));
run.log("resume-new-system", smr);
run.check(
  "resume with new append systemMessage: new marker present",
  smr.includes(NEW),
);
run.check(
  "resume with new append systemMessage: old customize marker (TONE) still present",
  smr.includes(TONE0),
);
run.check(
  "resume with new append systemMessage: old APPEND marker still present",
  smr.includes(APP0),
);
run.note(`resume system length ${smr.length}`);
await r1.disconnect();

// Resume with customize replacing different tone
const TONE2 = `TONE2MARK-${Math.floor(Math.random() * 1e6)}`;
const r2 = await client.resumeSession(id, {
  workingDirectory: run.workspace,
  permissions: { onRequest: approveAll },
  systemMessage: {
    mode: "customize",
    sections: { tone: { action: "replace", content: TONE2 } },
  },
});
const tr2 = track(run, r2, "resumeCust");
await turn(r2, "Say ok.");
const smr2 = content(sysEvents(tr2.events).at(-1));
run.check("resume with new customize: TONE2 present", smr2.includes(TONE2));
run.check(
  "resume with new customize: old TONE gone (replaced, not merged)",
  !smr2.includes(TONE0),
);
run.check("resume with new customize: old APPEND gone", !smr2.includes(APP0));
run.check(
  "resume with new customize: earlier RESUMEMARK gone",
  !smr2.includes(NEW),
);
await r2.disconnect();

// Replace mode
const s3 = await client.createSession({
  ...base,
  systemMessage: {
    mode: "replace",
    content: "You are a bot. Always end with REPLACEMARK.",
  },
});
const t3 = track(run, s3, "replace");
const _a3 = await turn(s3, "Say ok.");
const sm3 = content(sysEvents(t3.events)[0]);
run.note(`replace-mode system length ${sm3.length}: ${sm3.slice(0, 300)}`);
run.check(
  "replace: system.message is (nearly) just the replacement",
  sm3.length < 3000 && sm3.includes("REPLACEMARK"),
  sm3.length,
);
await s3.disconnect();
await client.stop();
run.finish();
process.exit(0);
