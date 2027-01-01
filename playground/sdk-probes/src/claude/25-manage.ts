// rename/tag/archive/delete, persistSession:false, continue, rewindFiles on resumed live query.

import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  archiveSession,
  deleteSession,
  forkSession,
  getSessionInfo,
  getSessionMessages,
  listSessions,
  query,
  renameSession,
  type SDKUserMessage,
  tagSession,
} from "@anthropic-ai/claude-agent-sdk";
import { startRun } from "../lib/run.ts";
import { BASE, turn } from "./29-lib.ts";

const run = startRun("claude-25-manage");
const cwd = realpathSync(run.workspace);
const file = (sid: string) =>
  join(
    homedir(),
    ".claude/projects",
    cwd.replace(/[^a-zA-Z0-9]/g, "-"),
    `${sid}.jsonl`,
  );
const o = { cwd, tools: [] as string[] };

const t1 = await turn(run, "t1", "Say hi.", o);
const sid = t1.sid;
await renameSession(sid, "My renamed chat", { dir: cwd });
await tagSession(sid, "probe", { dir: cwd });
let info = await getSessionInfo(sid, { dir: cwd });
run.note(
  `after rename+tag: ${JSON.stringify({ summary: info?.summary, customTitle: info?.customTitle, tag: info?.tag })}`,
);
run.check("rename visible", info?.customTitle === "My renamed chat");
await archiveSession(sid, { dir: cwd });
const l = (await listSessions({ dir: cwd })).find((s) => s.sessionId === sid);
run.note(
  `archived listing: ${JSON.stringify({ archived: (l as any)?.archived, present: !!l })}`,
);
run.check(
  "archived still listed with archived:true",
  (l as any)?.archived === true,
);
const _t1b = await turn(run, "t1b", "Say hi again.", { ...o, resume: sid });
info = await getSessionInfo(sid, { dir: cwd });
run.note(`after prompt: archived=${(info as any)?.archived}`);
const fk = await forkSession(sid, { dir: cwd });
const fkInfo = await getSessionInfo(fk.sessionId, { dir: cwd });
run.note(
  `fork title: ${fkInfo?.summary} | keys: ${Object.keys(fkInfo ?? {}).join(",")}`,
);
// continue
const tc = await turn(run, "continue", "What did I ask first? Quote it.", {
  ...o,
  continue: true,
});
run.note(
  `continue: sid=${tc.sid.slice(0, 8)} is source? ${tc.sid === sid} is fork? ${tc.sid === fk.sessionId}; ${tc.text}`,
);
// delete
const jsonlBefore = existsSync(file(sid));
await deleteSession(sid, { dir: cwd });
run.check("deleteSession removes jsonl", jsonlBefore && !existsSync(file(sid)));
run.check(
  "getSessionMessages empty after delete",
  (await getSessionMessages(sid, { dir: cwd })).length === 0,
);
const err = await turn(run, "resume-deleted", "hi", { ...o, resume: sid }).then(
  (r) => `OK sid=${r.sid} same=${r.sid === sid}`,
  (e) => `ERR ${String(e).slice(0, 200)}`,
);
run.note(`resume deleted session: ${err}`);
const del2 = await deleteSession(sid, { dir: cwd }).then(
  () => "ok",
  (e) => `throws: ${String(e).slice(0, 100)}`,
);
run.note(`delete again: ${del2}`);
// persistSession false
const tp = await turn(run, "nopersist", "Remember Z=9. Reply ok.", {
  ...o,
  persistSession: false,
});
run.note(
  `persistSession:false sid=${tp.sid.slice(0, 8)} file exists=${existsSync(file(tp.sid))} getSessionMessages=${(await getSessionMessages(tp.sid, { dir: cwd })).length}`,
);
run.check(
  "persistSession:false writes no transcript",
  !existsSync(file(tp.sid)),
);
const rp = await turn(run, "nopersist-resume", "What is Z?", {
  ...o,
  resume: tp.sid,
}).then(
  (r) => `OK ${r.text.slice(0, 80)}`,
  (e) => `ERR ${String(e).slice(0, 200)}`,
);
run.note(`resume non-persisted: ${rp}`);
// explicit sessionId
const mine = randomUUID();
const ts = await turn(run, "explicit-id", "hi", { ...o, sessionId: mine });
run.check("options.sessionId honoured", ts.sid === mine, ts.sid);

// rewindFiles on a resumed live query
const uid = randomUUID();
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
const first = await turn(
  run,
  "rw1",
  "Use the Write tool to create keep.txt containing v1. Reply done.",
  { cwd, tools: ["Write", "Edit"], enableFileCheckpointing: true },
);
let go!: () => void;
const gate = new Promise<void>((r) => (go = r));
const q = query({
  prompt: (async function* () {
    yield um(
      "Use the Write tool to overwrite keep.txt with v2. Reply done.",
      uid,
    );
    await gate;
  })(),
  options: {
    ...BASE,
    cwd,
    resume: first.sid,
    tools: ["Write", "Edit"],
    enableFileCheckpointing: true,
  },
});
for await (const m of q) {
  if (m.type === "result") break;
}
// NOTE: breaking the for-await may close the query; use iterator instead
const rw = await q
  .rewindFiles(uid)
  .catch((e) => ({ err: String(e).slice(0, 120) }));
run.note(
  `rewindFiles after for-await break on resumed query: ${JSON.stringify(rw)} keep.txt=${existsSync(join(cwd, "keep.txt")) ? readFileSync(join(cwd, "keep.txt"), "utf8") : "<none>"}`,
);
go();
run.finish();
