// Item 3: history rewind (conversation / conversation-and-files), truncate, snapshot_rewind event.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { startRun } from "../lib/run.ts";
import { approveAllPerm, MODEL, newClient, slim, turn } from "./20-common.ts";

const run = startRun("copilot-22-rewind");
const client = await newClient();
const session = await client.createSession({
  model: MODEL,
  workingDirectory: run.workspace,
  permissions: approveAllPerm,
  filesystem: { trackFileChanges: true },
});
const live: any[] = [];
session.on((e) => live.push(slim(e)));
const rpc = (session as any).rpc.history;
const file = join(run.workspace, "made.txt");

await turn(run, session, "Remember A=1. Reply with just ok.");
await turn(
  run,
  session,
  "Create the file made.txt in the working directory containing exactly the text TWO. Use a tool; then reply done.",
);
run.check(
  "turn 2 wrote made.txt",
  existsSync(file),
  existsSync(file) && readFileSync(file, "utf8"),
);
await turn(run, session, "Remember C=3. Reply with just ok.");
const ev0 = await session.getEvents();
console.log(ev0.map((e) => JSON.stringify(slim(e))).join("\n"));
run.log("events-before", ev0);

const pts = await rpc.listRewindPoints();
run.log("rewindPoints", pts);
run.note(`rewind points: ${JSON.stringify(pts)}`);
const p2 = pts.points.find((p: any) => /made\.txt/.test(p.userMessage));
const p3 = pts.points.find((p: any) => /C=3/.test(p.userMessage));
run.check(
  "rewind point for turn 2 is the user.message event id",
  ev0.some((e) => e.id === p2?.eventId && e.type === "user.message"),
  p2,
);
try {
  const prev = await rpc.previewRewind({ eventId: p2.eventId });
  run.note(`previewRewind(turn2): ${JSON.stringify(prev)}`);
} catch (e) {
  run.note(`previewRewind err ${(e as Error).message}`);
}

// (a) conversation-only rewind to turn 3 start: drops turn 3, file stays
const r1 = await rpc.rewind({ eventId: p3.eventId, mode: "conversation" });
run.note(`rewind conversation @turn3: ${JSON.stringify(r1)}`);
run.check(
  "conversation rewind success; file untouched",
  r1.outcome === "success" && existsSync(file),
  r1,
);
const ev1 = await session.getEvents();
const gone = ev0.filter((e) => !ev1.some((x) => x.id === e.id));
run.note(
  `after conv rewind: ${ev1.length} events (was ${ev0.length}); removed types: ${gone.map((e) => e.type).join(",")}; tail: ${JSON.stringify(ev1.slice(-3).map(slim))}`,
);
run.check(
  "rewound boundary event (user C=3) itself removed (inclusive)",
  !ev1.some((e) => e.id === p3.eventId),
);
const q1 = await turn(
  run,
  session,
  "What do you remember: A, C? Answer 'A=?,C=?', unknown if never told.",
);
run.check(
  "model forgot C after conversation rewind",
  !/C\s*=\s*3/.test(q1.text) && /A\s*=\s*1/.test(q1.text),
  q1.text,
);

// (b) conversation-and-files back to turn 2 start: file removed
const pts2 = await rpc.listRewindPoints();
const p2b = pts2.points.find((p: any) => /made\.txt/.test(p.userMessage));
run.note(
  `points now: ${JSON.stringify(pts2.points.map((p: any) => ({ id: p.eventId, canRestoreFiles: p.canRestoreFiles, fileCount: p.fileCount })))}`,
);
const r2 = await rpc.rewind({
  eventId: p2b.eventId,
  mode: "conversation-and-files",
});
run.note(`rewind conversation-and-files @turn2: ${JSON.stringify(r2)}`);
run.check("files rewind success", r2.outcome === "success", r2);
run.check(
  "made.txt removed/restored by rewind",
  !existsSync(file),
  existsSync(file),
);
const ev2 = await session.getEvents();
run.log("events-after", ev2);
console.log(ev2.map((e) => JSON.stringify(slim(e))).join("\n"));
run.note(
  `live types incl rewind: ${[...new Set(live.map((e) => e.type))].filter((t) => /rewind|truncat|snapshot/.test(t)).join(",") || "(none)"}`,
);
run.note(
  `live rewind-ish events: ${JSON.stringify(live.filter((e) => /rewind|truncat|snapshot/.test(e.type)))}`,
);
run.check(
  "snapshot_rewind in persisted getEvents",
  ev2.some((e) => /rewind|truncat/.test(e.type)),
  ev2.filter((e) => /rewind|truncat/.test(e.type)).map(slim),
);
const q2 = await turn(
  run,
  session,
  "What do you remember: A, C? Does made.txt exist (check with a tool)?",
);
run.note(`after files rewind answer: ${q2.text}`);

// disk after rewind
const disk = readFileSync(
  join(
    process.env.HOME!,
    ".copilot",
    "session-state",
    session.sessionId,
    "events.jsonl",
  ),
  "utf8",
)
  .trim()
  .split("\n")
  .map((l) => JSON.parse(l));
run.note(
  `disk events after rewind: ${disk.length}; types tail: ${disk
    .slice(-6)
    .map((e: any) => e.type)
    .join(",")}`,
);

// (c) truncate to unknown id error, rewind errors
for (const [label, args] of [
  ["badId", { eventId: "nope", mode: "conversation" }],
  ["files-nontracked-n/a", { eventId: ev2[0].id, mode: "conversation" }],
] as const) {
  try {
    run.note(`rewind ${label}: ${JSON.stringify(await rpc.rewind(args))}`);
  } catch (e) {
    run.note(`rewind ${label} error: ${(e as Error).message}`);
  }
}
// untracked session: conversation-and-files outcome
const s2 = await client.createSession({
  model: MODEL,
  workingDirectory: run.workspace,
  permissions: approveAllPerm,
});
await turn(run, s2, "Say ok.");
const pp = await (s2 as any).rpc.history.listRewindPoints();
run.note(`untracked listRewindPoints: ${JSON.stringify(pp)}`);
const rr = await (s2 as any).rpc.history.rewind({
  eventId: pp.points[0].eventId,
  mode: "conversation-and-files",
});
run.note(`untracked rewind files: ${JSON.stringify(rr)}`);
run.check(
  "untracked + files mode => file-change-tracking-disabled",
  rr.outcome === "file-change-tracking-disabled",
  rr,
);
await s2.disconnect();
await client.deleteSession(s2.sessionId);
await session.disconnect();
await client.deleteSession(session.sessionId);
await client.stop();
run.finish();
process.exit(0);
