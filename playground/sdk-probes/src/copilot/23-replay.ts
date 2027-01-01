// Item 4: does resume re-emit history? how to replay a transcript from getEvents.
import { startRun } from "../lib/run.ts";
import { approveAllPerm, MODEL, newClient, slim, turn } from "./20-common.ts";

const run = startRun("copilot-23-replay");
const c1 = await newClient();
const s = await c1.createSession({
  model: MODEL,
  workingDirectory: run.workspace,
  permissions: approveAllPerm,
});
await turn(run, s, "Remember A=1. Reply ok.");
await turn(run, s, "Run `echo hello > h.txt` with a tool then say done.");
const id = s.sessionId;
const orig = await s.getEvents();
await s.disconnect();
await c1.stop();

async function resumeWith(label: string, suppress: boolean) {
  const c = await newClient();
  const seen: any[] = [];
  const late: any[] = [];
  const rs = await c.resumeSession(id, {
    workingDirectory: run.workspace,
    permissions: approveAllPerm,
    suppressResumeEvent: suppress,
    events: { onEvent: (e: any) => seen.push(slim(e)) },
  });
  rs.on((e) => late.push(slim(e)));
  await new Promise((r) => setTimeout(r, 2500));
  const ev = await rs.getEvents();
  run.log(`resume-${label}`, { seen, late, getEvents: ev.map(slim) });
  const histIds = new Set(orig.map((e) => e.id));
  const replayed = seen.filter((e) => histIds.has(e.id));
  run.note(
    `${label}: handler saw ${seen.length} events; ${replayed.length} are historical ids; types=${[...new Set(seen.map((e) => e.type))].join(",")}`,
  );
  run.note(
    `${label}: late handler saw ${late.length}; getEvents=${ev.length} (orig ${orig.length}); new in getEvents: ${ev
      .filter((e) => !histIds.has(e.id))
      .map((e) => e.type)
      .join(",")}`,
  );
  const r = { seen, ev, rs, c };
  return r;
}
const a = await resumeWith("default", false);
run.check(
  "resume does NOT re-emit historical events to handler",
  !a.seen.some((e) =>
    orig.some((o) => o.id === e.id && o.type !== "session.start"),
  ),
  a.seen.length,
);
run.check(
  "resume appends session.resume to journal",
  a.ev.some((e) => e.type === "session.resume"),
  a.ev.slice(-3).map(slim),
);
const resumeEv = a.ev.find((e) => e.type === "session.resume");
run.note(`session.resume event: ${JSON.stringify(resumeEv)?.slice(0, 500)}`);
await a.rs.disconnect();
await a.c.stop();
const b = await resumeWith("suppress", true);
run.check(
  "suppressResumeEvent=true => no new session.resume appended",
  b.ev.filter((e) => e.type === "session.resume").length ===
    a.ev.filter((e) => e.type === "session.resume").length,
  b.ev.filter((e) => e.type === "session.resume").length,
);
// transcript projection
const proj = b.ev
  .filter((e) =>
    [
      "user.message",
      "assistant.message",
      "tool.execution_start",
      "tool.execution_complete",
      "assistant.reasoning",
    ].includes(e.type),
  )
  .map((e) => ({ id: e.id, type: e.type, d: e.data }));
run.log("projection", proj);
console.log(
  JSON.stringify(
    proj.map((p) => ({ type: p.type, keys: Object.keys(p.d as object) })),
    null,
    0,
  ),
);
const tc = b.ev.find((e) => e.type === "tool.execution_start");
const tcc = b.ev.find((e) => e.type === "tool.execution_complete");
run.note(
  `tool.execution_start data: ${JSON.stringify(tc?.data).slice(0, 700)}`,
);
run.note(
  `tool.execution_complete data: ${JSON.stringify(tcc?.data).slice(0, 900)}`,
);
const am = b.ev
  .filter((e) => e.type === "assistant.message")
  .map((e) => JSON.stringify(e.data).slice(0, 500));
run.note(`assistant.message samples: ${am.join(" || ")}`);
const readPersist = await (b.c.rpc as any).sessions.readPersistedEvents({
  sessionId: id,
});
run.check(
  "readPersistedEvents returns cold history w/o resume",
  readPersist.events.length > 0,
  { n: readPersist.events.length },
);
await b.rs.disconnect();
await b.c.deleteSession(id);
await b.c.stop();
run.finish();
process.exit(0);
