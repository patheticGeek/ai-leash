// enableFileCheckpointing + rewindFiles; resumeSessionAt as conversation rewind.

import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  getSessionMessages,
  query,
  type SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { startRun } from "../lib/run.ts";
import { BASE, turn } from "./29-lib.ts";

const run = startRun("claude-22-rewind");
const cwd = run.workspace;
const f = join(cwd, "out.txt");
const u1 = randomUUID(),
  u2 = randomUUID();
const um = (
  text: string,
  uuid: ReturnType<typeof randomUUID>,
): SDKUserMessage => ({
  type: "user",
  uuid,
  session_id: "",
  parent_tool_use_id: null,
  message: { role: "user", content: [{ type: "text", text }] },
});
let release!: () => void;
const gate = new Promise<void>((r) => (release = r));
let _nextTurn: ((m: SDKUserMessage | null) => void) | undefined;
async function* input() {
  yield um(
    "Use the Write tool to create out.txt with content exactly v1 (no newline). Then reply 'done'.",
    u1,
  );
  await gate;
  yield um(
    "Use the Write tool to overwrite out.txt with exactly v2, then use the Write tool to create new.txt with content x. Then reply 'done'.",
    u2,
  );
  await new Promise(() => {}); // keep stream open until we close the query
}
const q = query({
  prompt: input(),
  options: {
    ...BASE,
    cwd,
    enableFileCheckpointing: true,
    tools: ["Bash", "Write", "Edit"],
    extraArgs: {},
  },
});
let results = 0,
  sid = "";
const snap: string[] = [];
const it = q[Symbol.asyncIterator]();
while (true) {
  const { value: m, done } = await it.next();
  if (done) break;
  run.log(m.type, m);
  if ((m as any).session_id) sid = (m as any).session_id;
  if (m.type === "user" && (m as any).isReplay)
    run.note("replay user msg seen");
  if (m.type === "result") {
    results++;
    snap.push(existsSync(f) ? readFileSync(f, "utf8") : "<none>");
    if (results === 1) release();
    if (results === 2) break;
  }
}
run.note(
  `after turns: out.txt=${snap.join(" -> ")} new.txt=${existsSync(join(cwd, "new.txt"))}`,
);
const dry = await q.rewindFiles(u2, { dryRun: true });
run.note(`dryRun rewind to u2: ${JSON.stringify(dry)}`);
run.check("dryRun doesn't change files", readFileSync(f, "utf8") === "v2");
const rw = await q.rewindFiles(u2);
run.note(
  `rewind to u2 (state before turn2): ${JSON.stringify(rw)} out.txt=${existsSync(f) ? readFileSync(f, "utf8") : "<none>"} new.txt=${existsSync(join(cwd, "new.txt"))}`,
);
run.check(
  "rewindFiles(u2) restores out.txt to v1 and removes new.txt",
  readFileSync(f, "utf8") === "v1" && !existsSync(join(cwd, "new.txt")),
  rw,
);
const rw1 = await q.rewindFiles(u1);
run.note(
  `rewind to u1: ${JSON.stringify(rw1)} out.txt exists=${existsSync(f)}`,
);
run.check(
  "rewindFiles(u1) removes out.txt (created in turn1)",
  !existsSync(f),
  rw1,
);
// does conversation get rewound by rewindFiles?
const msgsAfter = await getSessionMessages(sid, { dir: cwd });
run.check(
  "rewindFiles does NOT truncate conversation",
  msgsAfter.some((m) => JSON.stringify(m.message).includes("v2")),
  msgsAfter.length,
);
q.close();
// are checkpoints usable after the process ended / on resume?
const q2 = query({
  prompt: "reply ok",
  options: {
    ...BASE,
    cwd,
    resume: sid,
    enableFileCheckpointing: true,
    tools: [],
  },
});
for await (const m of q2) {
  if (m.type === "result") break;
}
const rw2 = await q2
  .rewindFiles(u2, { dryRun: true })
  .catch((e) => ({ err: String(e) }));
run.note(`rewindFiles on a resumed query (dryRun): ${JSON.stringify(rw2)}`);
q2.close();

// conversation rewind via resumeSessionAt (no fork)
const ms = await getSessionMessages(sid, { dir: cwd });
const _firstAsst = ms.filter((m) => m.type === "assistant").at(-1)!; // last assistant of turn1? find by content
const idxU2 = ms.findIndex((m) => m.uuid === u2);
run.note(
  `msgs: ${ms.map((m, i) => `${i}:${m.type}:${m.uuid.slice(0, 6)}${m.uuid === u1 ? "(u1)" : m.uuid === u2 ? "(u2)" : ""}`).join(" ")}`,
);
const turn1End = ms[idxU2 - 1];
const r = await turn(
  run,
  "rewind-resumeAt",
  "Does out.txt mention v2 in our conversation? Just yes/no, no tools.",
  { cwd, resume: sid, resumeSessionAt: turn1End.uuid, tools: [] },
);
run.note(
  `resumeSessionAt(no fork): new sid same? ${r.sid === sid} (${r.sid}); text: ${r.text}`,
);
const after = await getSessionMessages(sid, { dir: cwd });
const afterNew =
  r.sid !== sid ? await getSessionMessages(r.sid, { dir: cwd }) : [];
run.note(
  `source msgs now ${after.length} (was ${ms.length}); new-session msgs ${afterNew.length}`,
);
run.finish();
