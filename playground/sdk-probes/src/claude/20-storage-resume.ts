// Storage format, list/getSessionMessages, resume replay.

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  getSessionInfo,
  getSessionMessages,
  listSessions,
} from "@anthropic-ai/claude-agent-sdk";
import { startRun } from "../lib/run.ts";
import { kinds, turn } from "./29-lib.ts";

const run = startRun("claude-20-storage-resume");
const cwd = run.workspace;
const t1 = await turn(
  run,
  "t1",
  "Remember A=1. Then run bash `cat notes.txt` and tell me the first line.",
  { cwd },
);
run.note(`t1 msg kinds: ${kinds(t1.msgs).join(", ")}`);
const sid = t1.sid;
run.note(`sid ${sid}`);
const real = (await import("node:fs")).realpathSync(cwd);
const enc = real.replace(/[^a-zA-Z0-9]/g, "-");
const file = join(homedir(), ".claude/projects", enc, `${sid}.jsonl`);
run.check(
  "transcript at ~/.claude/projects/<enc cwd>/<id>.jsonl",
  existsSync(file),
  file,
);
const lines = readFileSync(file, "utf8")
  .trim()
  .split("\n")
  .map((l) => JSON.parse(l));
run.note(
  `jsonl line types: ${lines.map((l) => l.type + (l.message?.content?.[0]?.type ? `:${l.message.content[0].type}` : "")).join(" | ")}`,
);
run.log("jsonl", lines);
console.log(
  JSON.stringify(
    lines.map((l) => ({
      ...l,
      message: l.message
        ? {
            role: l.message.role,
            content: JSON.stringify(l.message.content).slice(0, 150),
          }
        : undefined,
    })),
    null,
    0,
  ).slice(0, 4000),
);
const chainOk = lines
  .filter((l) => l.uuid)
  .every(
    (l, i, a) =>
      i === 0 ||
      l.parentUuid === null ||
      a.some((x) => x.uuid === l.parentUuid),
  );
run.check("parentUuid chain resolves", chainOk);

const msgs = await getSessionMessages(sid, { dir: cwd });
run.log("getSessionMessages", msgs);
run.note(
  `getSessionMessages: ${msgs.map((m) => `${m.type}:${JSON.stringify((m.message as any)?.content)?.slice(0, 60)}`).join(" | ")}`,
);
const msgsSys = await getSessionMessages(sid, {
  dir: cwd,
  includeSystemMessages: true,
});
run.note(`with system: ${msgsSys.length} vs ${msgs.length}`);
const list = await listSessions({ dir: cwd });
run.log("listSessions", list);
run.note(`listSessions: ${JSON.stringify(list)}`);
run.log("info", await getSessionInfo(sid, { dir: cwd }));

// resume
const t2 = await turn(
  run,
  "t2",
  "What was A? And what was the first line of notes.txt?",
  { cwd, resume: sid },
);
run.note(`t2 kinds: ${kinds(t2.msgs).join(", ")}`);
run.note(`t2 text: ${t2.text}`);
run.check("resume keeps same session id", t2.sid === sid, {
  a: sid,
  b: t2.sid,
});
const userReplays = t2.msgs.filter((m) => m.type === "user");
run.check(
  "resume does NOT replay old messages in stream",
  userReplays.length === 0 &&
    t2.msgs.filter((m) => m.type === "assistant").length <= 1,
  kinds(t2.msgs),
);
run.check(
  "model remembers",
  /1/.test(t2.text) && /alpha/i.test(t2.text),
  t2.text,
);
const msgs2 = await getSessionMessages(sid, { dir: cwd });
run.note(`after resume: ${msgs2.length} messages (was ${msgs.length})`);
const lines2 = readFileSync(file, "utf8").trim().split("\n").length;
run.note(
  `jsonl lines ${lines.length} -> ${lines2} (same file appended: ${lines2 > lines.length})`,
);
// replaySynthetic option?
run.finish();
