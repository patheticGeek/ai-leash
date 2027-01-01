// Items 1, 2, 7: event journal, on-disk store, fork, delete, names, list filter.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { startRun } from "../lib/run.ts";
import { MODEL, newClient, rejectAll, slim, turn } from "./20-common.ts";

const run = startRun("copilot-21-journal-fork");
const client = await newClient();
const session = await client.createSession({
  model: MODEL,
  name: `probe-journal-${Date.now()}`,
  workingDirectory: run.workspace,
  permissions: rejectAll,
});
const id = session.sessionId;
const live: unknown[] = [];
session.on((e) => live.push(slim(e)));
run.note(`session ${id} workspacePath=${session.workspacePath}`);

const facts = ["A=1", "B=2", "C=3"];
const userIds: string[] = [];
for (const f of facts) {
  const t = await turn(
    run,
    session,
    `Remember that ${f}. Reply with just "ok".`,
  );
  userIds.push(t.messageId);
}
const events = await session.getEvents();
run.log("getEvents", events);
console.log(events.map((e) => JSON.stringify(slim(e))).join("\n"));
run.note(
  `live types: ${[...new Set(live.map((e) => (e as { type: string }).type))].join(", ")}`,
);
run.note(
  `persisted types: ${[...new Set(events.map((e) => e.type))].join(", ")}`,
);
run.check(
  "send() id equals user.message event id",
  events.some((e) => e.id === userIds[0] && e.type === "user.message"),
  userIds,
);
run.check(
  "no ephemeral events in getEvents",
  !events.some((e) => (e as { ephemeral?: boolean }).ephemeral === true),
);
// parentId chain
const byId = new Map(events.map((e) => [e.id, e]));
let linear = true;
for (let i = 1; i < events.length; i++)
  if (events[i].parentId !== events[i - 1].id) linear = false;
run.check("parentId chain is linear (each = previous id)", linear);
run.check(
  "all parentIds resolve",
  events.every((e) => !e.parentId || byId.has(e.parentId)),
);

// disk
const dir = join(homedir(), ".copilot", "session-state", id);
const files = existsSync(dir)
  ? readdirSync(dir).map((f) => `${f} (${statSync(join(dir, f)).size}b)`)
  : [];
run.note(`disk ${dir}: ${files.join(", ")}`);
let diskEvents: any[] = [];
const ej = join(dir, "events.jsonl");
if (existsSync(ej)) {
  diskEvents = readFileSync(ej, "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
  run.log("disk-events", diskEvents);
  const a = events.map((e) => e.id).join(",");
  const b = diskEvents.map((e) => e.id).join(",");
  run.check("events.jsonl ids == getEvents ids", a === b, {
    getEvents: events.length,
    disk: diskEvents.length,
  });
  run.check("events.jsonl line keys", true, Object.keys(diskEvents[0]));
  run.note(`disk first: ${JSON.stringify(diskEvents[0]).slice(0, 300)}`);
}
for (const f of ["workspace.yaml"])
  if (existsSync(join(dir, f)))
    run.note(`${f}: ${readFileSync(join(dir, f), "utf8").slice(0, 600)}`);

// persisted read via RPC without activating
try {
  const r = await (client.rpc as any).sessions.readPersistedEvents({
    sessionId: id,
  });
  run.log("readPersistedEvents", r);
  run.note(
    `readPersistedEvents: ${Object.keys(r)} n=${r.events?.length} cursorStatus=${r.cursorStatus} hasMore=${r.hasMore}`,
  );
} catch (e) {
  run.note(`readPersistedEvents error: ${(e as Error).message}`);
}

// listSessions, filter
const all = await client.listSessions();
const mine = all.find((s) => s.sessionId === id);
run.log("listSessions-mine", mine);
run.note(`listSessions mine: ${JSON.stringify(mine)}`);
const filt = await client.listSessions({ workingDirectory: run.workspace });
run.log("listSessions-filtered", filt);
run.check(
  "filter workingDirectory returns only this cwd",
  filt.length >= 1 &&
    filt.every((s) => JSON.stringify(s.context).includes(run.workspace)),
  filt.map((s) => s.context),
);
run.check(
  "name appears in metadata?",
  JSON.stringify(mine).includes("probe-journal"),
  mine,
);
try {
  const names = await (client.rpc as any).sessions.findByName?.({
    name: (mine as any)?.name ?? "x",
  });
  run.note(`findByName: ${JSON.stringify(names)}`);
} catch (e) {
  run.note(`findByName err ${(e as Error).message}`);
}

// ---- Fork after turn 1: toEventId candidates
const firstUser = events.find((e) => e.type === "user.message")!;
const turn1End = events.findIndex(
  (e) =>
    e.type === "assistant.turn_end" ||
    (e.type as string) === "assistant.turn_end",
);
const secondUser = events.filter((e) => e.type === "user.message")[1];
run.note(
  `firstUser=${firstUser.id} secondUser=${secondUser.id} turn1End idx=${turn1End}`,
);
const beforeEv = await session.getEvents();
const before = beforeEv.length;

async function tryFork(label: string, toEventId: string | undefined) {
  try {
    const r = await (client.rpc as any).sessions.fork({
      sessionId: id,
      toEventId,
      name: `fork-${label}`,
    });
    const fs = await client.resumeSession(r.sessionId, {
      workingDirectory: run.workspace,
      permissions: rejectAll,
    });
    const fe = await fs.getEvents();
    const ans = await turn(
      run,
      fs,
      "What values of A, B and C do you remember? Answer like A=?,B=?,C=? and say 'unknown' if you were never told.",
    );
    run.log(`fork-${label}`, { r, events: fe.map(slim), ans: ans.text });
    console.log(
      `fork ${label}: ${r.sessionId} ${fe.length} events; answer: ${ans.text}`,
    );
    await fs.disconnect();
    return { r, fe, ans };
  } catch (e) {
    run.note(`fork ${label} error: ${(e as Error).message}`);
    run.log(`fork-${label}-error`, e);
    return null;
  }
}
const f1 = await tryFork("toSecondUser", secondUser.id);
if (f1) {
  const ids = f1.fe.map((e) => e.id);
  run.check(
    "fork toEventId=second user.message is EXCLUSIVE (second user.message absent)",
    !ids.includes(secondUser.id),
    ids.length,
  );
  run.check(
    "fork keeps turn 1 and forgets B,C",
    /A\s*=\s*1/.test(f1.ans.text) && !/B\s*=\s*2/.test(f1.ans.text),
    f1.ans.text,
  );
  run.check("fork gets new event ids or same ids?", true, {
    sameIds:
      f1.fe
        .slice(0, 3)
        .map((e) => e.id)
        .join() ===
      events
        .slice(0, 3)
        .map((e) => e.id)
        .join(),
  });
  run.note(
    `fork event ids first3: ${f1.fe.slice(0, 3).map((e) => e.id)} vs source ${events.slice(0, 3).map((e) => e.id)}; types ${f1.fe.map((e) => e.type).join(",")}`,
  );
}
const afterEv = await session.getEvents();
const after = afterEv.length;
run.note(
  `source new events after forks: ${JSON.stringify(afterEv.filter((e) => !beforeEv.some((b) => b.id === e.id)).map(slim))}`,
);
run.check("source untouched by fork", after === before, { before, after });
const f2 = await tryFork("toFirstUser", firstUser.id);
if (f2) run.note(`toFirstUser fork events=${f2.fe.length}: ${f2.ans.text}`);
const f3 = await tryFork("noBoundary", undefined);
if (f3) run.note(`noBoundary fork events=${f3.fe.length}: ${f3.ans.text}`);
const f4 = await tryFork("badId", "nonexistent-id");
run.check("bad toEventId rejected", f4 === null);

// source still answers
const src = await turn(run, session, "What is C? Reply 'C=?'");
run.check("source session still remembers C=3", /3/.test(src.text), src.text);

// ---- delete
const forkIds = [f1, f2, f3]
  .filter(Boolean)
  .map((f) => f?.r.sessionId as string);
await session.disconnect();
const listBefore = (await client.listSessions()).map((s) => s.sessionId);
await client.deleteSession(id);
const listAfter = (await client.listSessions()).map((s) => s.sessionId);
run.check(
  "deleteSession removes from list",
  listBefore.includes(id) && !listAfter.includes(id),
);
run.check("deleteSession removes disk dir", !existsSync(dir), dir);
let resumeErr = "";
try {
  await client.resumeSession(id, {
    workingDirectory: run.workspace,
    permissions: rejectAll,
  });
} catch (e) {
  resumeErr = (e as Error).message;
}
run.check("resume after delete fails", resumeErr !== "", resumeErr);
// forks survive deleting source?
const fdir = forkIds[0]
  ? join(homedir(), ".copilot", "session-state", forkIds[0])
  : "";
run.check("fork survives deletion of source", !!fdir && existsSync(fdir), fdir);
for (const f of forkIds) await client.deleteSession(f).catch(() => {});
await client.stop();
run.finish();
process.exit(0);
