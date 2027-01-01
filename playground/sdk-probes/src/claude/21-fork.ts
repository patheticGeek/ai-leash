// 3-turn chat, fork at turn 1 via forkSession(upToMessageId) and resume+forkSession+resumeSessionAt.
import {
  forkSession,
  getSessionMessages,
  listSessions,
} from "@anthropic-ai/claude-agent-sdk";
import { startRun } from "../lib/run.ts";
import { turn } from "./29-lib.ts";

const run = startRun("claude-21-fork");
const cwd = run.workspace;
const sys = { systemPrompt: "Answer tersely. No tools." } as const;
const ask = "List every fact I told you to remember as K=V pairs, or say NONE.";
const t1 = await turn(run, "t1", "Remember A=1. Reply 'ok'.", {
  cwd,
  ...sys,
  tools: [],
});
const sid = t1.sid;
await turn(run, "t2", "Remember B=2. Reply 'ok'.", {
  cwd,
  ...sys,
  tools: [],
  resume: sid,
});
await turn(run, "t3", "Remember C=3. Reply 'ok'.", {
  cwd,
  ...sys,
  tools: [],
  resume: sid,
});
const brief = (ms: any[]) =>
  ms.map(
    (m, i) =>
      `${i}:${m.type}:${m.uuid.slice(0, 8)}:${JSON.stringify(m.message.content).slice(0, 50)}`,
  );
const src = await getSessionMessages(sid, { dir: cwd });
run.note(`source msgs:\n    ${brief(src).join("\n    ")}`);
// indexes: 0 u1, 1 a1, 2 u2, 3 a2, 4 u3, 5 a3 (expected)
const idx = (type: string, n: number) => src.filter((m) => m.type === type)[n];
const u1 = idx("user", 0),
  _a1 = idx(
    "assistant",
    src.filter((m) => m.type === "assistant").findIndex((_m, _i, _a) => true) >=
      0
      ? 0
      : 0,
  );
const assistants = src.filter((m) => m.type === "assistant");
const a1last = assistants.findLast(
  (m) =>
    m.uuid &&
    src.indexOf(m) < src.indexOf(src.filter((x) => x.type === "user")[1]),
)!;
run.note(`a1last ${a1last.uuid} u1 ${u1.uuid}`);
const before = JSON.stringify(src.map((m) => m.uuid));

// A: forkSession up to a1last (inclusive?)
const fA = await forkSession(sid, {
  dir: cwd,
  upToMessageId: a1last.uuid,
  title: "fork-at-a1",
});
run.log("forkA", fA);
const msgsA = await getSessionMessages(fA.sessionId, { dir: cwd });
run.note(`forkA msgs (${msgsA.length}): ${brief(msgsA).join(" | ")}`);
run.check("fork id differs", fA.sessionId !== sid);
run.check(
  "boundary inclusive: fork has u1+a1 (uuids REMAPPED, not equal to source)",
  msgsA.length === 2 &&
    msgsA[1].type === "assistant" &&
    !msgsA.some((m) => m.uuid === a1last.uuid),
);
run.note(
  "observed in JSONL: resume+forkSession copies entries with the SAME uuids; forkSession() remaps and writes forkedFrom{sessionId,messageUuid}",
);
run.check(
  "fork has no turn 2",
  msgsA.length < src.length && !JSON.stringify(msgsA).includes("B=2"),
);
const rA = await turn(run, "forkA-ask", ask, {
  cwd,
  ...sys,
  tools: [],
  resume: fA.sessionId,
});
run.note(`forkA remembers: ${rA.text}`);
run.check(
  "forkA remembers A only",
  /A\s*=\s*1/.test(rA.text) &&
    !/B\s*=\s*2/.test(rA.text) &&
    !/C\s*=\s*3/.test(rA.text),
  rA.text,
);

// B: forkSession up to the USER message u1 (boundary on a user msg)
const fB = await forkSession(sid, { dir: cwd, upToMessageId: u1.uuid });
const msgsB = await getSessionMessages(fB.sessionId, { dir: cwd });
run.note(
  `forkB (upTo user u1) msgs (${msgsB.length}): ${brief(msgsB).join(" | ")}`,
);

// C: resume + forkSession + resumeSessionAt
const rC = await turn(run, "forkC-ask", ask, {
  cwd,
  ...sys,
  tools: [],
  resume: sid,
  forkSession: true,
  resumeSessionAt: a1last.uuid,
});
run.note(`forkC sid ${rC.sid} text: ${rC.text}`);
run.check("resume+forkSession gives new id", rC.sid !== sid, rC.sid);
run.check(
  "forkC remembers A only",
  /A\s*=\s*1/.test(rC.text) && !/B\s*=\s*2/.test(rC.text),
  rC.text,
);
// D: resumeSessionAt without forkSession  (does it truncate source? new id?)
const srcAfter = await getSessionMessages(sid, { dir: cwd });
run.check(
  "source untouched after forks",
  JSON.stringify(srcAfter.map((m) => m.uuid)) === before,
  srcAfter.length,
);
const rSrc = await turn(run, "src-ask", ask, {
  cwd,
  ...sys,
  tools: [],
  resume: sid,
  forkSession: false,
});
run.check(
  "source still remembers A,B,C",
  /A\s*=\s*1/.test(rSrc.text) &&
    /B\s*=\s*2/.test(rSrc.text) &&
    /C\s*=\s*3/.test(rSrc.text),
  rSrc.text,
);
const list = await listSessions({ dir: cwd });
run.note(
  `list: ${list.map((s) => `${s.sessionId.slice(0, 8)} "${s.summary}" parent?=${JSON.stringify((s as any).parentSessionId ?? null)}`).join(" | ")}`,
);
run.log("list", list);
run.finish();
