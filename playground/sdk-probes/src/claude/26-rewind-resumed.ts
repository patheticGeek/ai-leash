// rewindFiles on a RESUMED live query, incl. a checkpoint from an earlier (closed) query.

import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { query, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { startRun } from "../lib/run.ts";
import { BASE } from "./29-lib.ts";

const run = startRun("claude-26-rewind-resumed");
const cwd = run.workspace;
const f = join(cwd, "keep.txt");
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
async function live(
  prompts: SDKUserMessage[],
  extra: object,
  then: (q: ReturnType<typeof query>, sid: string) => Promise<void>,
) {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const q = query({
    prompt: (async function* () {
      for (const p of prompts) yield p;
      await gate;
    })(),
    options: {
      ...BASE,
      cwd,
      tools: ["Write", "Edit"],
      enableFileCheckpointing: true,
      ...extra,
    },
  });
  let sid = "",
    n = 0;
  const it = q[Symbol.asyncIterator]();
  while (true) {
    const { value: m, done } = await it.next();
    if (done) break;
    if ((m as any).session_id) sid = (m as any).session_id;
    if (m.type === "result" && ++n === prompts.length) break;
  }
  await then(q, sid);
  release();
  q.close();
  return sid;
}
const u1 = randomUUID(),
  u2 = randomUUID();
const sid = await live(
  [um("Use the Write tool to create keep.txt containing v1. Reply done.", u1)],
  {},
  async () => {},
);
run.note(`query A done, keep.txt=${readFileSync(f, "utf8")}`);
await live(
  [um("Use the Write tool to overwrite keep.txt with v2. Reply done.", u2)],
  { resume: sid },
  async (q) => {
    run.note(`query B (resumed) keep.txt=${readFileSync(f, "utf8")}`);
    const r2 = await q.rewindFiles(u2);
    run.note(
      `rewind to u2 (B's own msg): ${JSON.stringify(r2)} -> ${readFileSync(f, "utf8")}`,
    );
    run.check(
      "rewind within resumed query to its own message",
      readFileSync(f, "utf8") === "v1",
    );
    await q.rewindFiles(u2).catch(() => {});
    const r1 = await q.rewindFiles(u1);
    run.note(
      `rewind to u1 (message from earlier, closed query A): ${JSON.stringify(r1)} keep.txt exists=${existsSync(f)}`,
    );
    run.check(
      "rewind across closed query to u1 removes keep.txt",
      r1.canRewind && !existsSync(f),
      r1,
    );
  },
);
run.finish();
