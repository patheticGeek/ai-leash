// Item 6: sessionFs provider — what calls arrive, can we own storage.

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  approveAll,
  CopilotClient,
  type SessionFsProvider,
} from "@microsoft/copilot-sdk";
import { startRun } from "../lib/run.ts";
import { MODEL, turn } from "./20-common.ts";

const run = startRun("copilot-25-sessionfs");
const root = join(run.dir, "fs-root");
mkdirSync(root, { recursive: true });
const calls: string[] = [];
const counts = new Map<string, number>();
const P = (p: string) => join(root, p);
const log = (op: string, ...a: unknown[]) => {
  const k =
    `${op} ${a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ")}`.slice(
      0,
      200,
    );
  calls.push(k);
  counts.set(op, (counts.get(op) ?? 0) + 1);
  run.log("fs", k);
};
const enoent = () => Object.assign(new Error("ENOENT"), { code: "ENOENT" });
const provider: SessionFsProvider = {
  async readFile(p) {
    log("readFile", p);
    if (!existsSync(P(p))) throw enoent();
    return readFileSync(P(p), "utf8");
  },
  async writeFile(p, c, _m) {
    log("writeFile", p, c.length);
    mkdirSync(dirname(P(p)), { recursive: true });
    writeFileSync(P(p), c);
  },
  async appendFile(p, c) {
    log("appendFile", p, c.length);
    mkdirSync(dirname(P(p)), { recursive: true });
    appendFileSync(P(p), c);
  },
  async exists(p) {
    log("exists", p);
    return existsSync(P(p));
  },
  async stat(p) {
    log("stat", p);
    if (!existsSync(P(p))) throw enoent();
    const s = statSync(P(p));
    return {
      isFile: s.isFile(),
      isDirectory: s.isDirectory(),
      size: s.size,
      mtime: s.mtime.toISOString(),
      birthtime: s.birthtime.toISOString(),
    } as any;
  },
  async mkdir(p, rec) {
    log("mkdir", p, rec);
    mkdirSync(P(p), { recursive: true });
  },
  async readdir(p) {
    log("readdir", p);
    if (!existsSync(P(p))) throw enoent();
    return readdirSync(P(p));
  },
  async readdirWithTypes(p) {
    log("readdirWithTypes", p);
    if (!existsSync(P(p))) throw enoent();
    return readdirSync(P(p), { withFileTypes: true }).map((d) => ({
      name: d.name,
      type: d.isDirectory() ? "directory" : "file",
    })) as any;
  },
  async rm(p, rec, force) {
    log("rm", p);
    try {
      rmSync(P(p), { recursive: rec, force });
    } catch {
      if (!force) throw enoent();
    }
  },
  async rename(a, b) {
    log("rename", a, b);
    mkdirSync(dirname(P(b)), { recursive: true });
    renameSync(P(a), P(b));
  },
};

const client = new CopilotClient({
  mode: "coding-agent",
  sessionFs: {
    initialCwd: run.workspace,
    sessionStatePath: "/session-state",
    conventions: "posix",
  },
});
await client.start();
const session = await client.createSession({
  model: MODEL,
  workingDirectory: run.workspace,
  permissions: { mode: "manual", onRequest: () => ({ kind: "reject" }) },
  state: { createSessionFsProvider: () => provider },
});
const t = await turn(run, session, "Say ok.");
run.check("turn works with custom sessionFs", /ok/i.test(t.text), t.text);
const ev = await session.getEvents();
run.note(
  `getEvents under sessionFs: ${ev.length} events: ${ev.map((e) => e.type).join(",")}`,
);
run.note(
  `fs call counts: ${[...counts].map(([k, v]) => `${k}×${v}`).join(", ")}`,
);
run.note(`first 25 calls:\n${calls.slice(0, 25).join("\n")}`);
const files = [] as string[];
(function walk(d: string) {
  for (const n of existsSync(d) ? readdirSync(d) : []) {
    const f = join(d, n);
    statSync(f).isDirectory() ? walk(f) : files.push(f.replace(root, ""));
  }
})(root);
run.note(`files in our store: ${files.join(", ")}`);
const evj = files.find((f) => f.endsWith("events.jsonl"));
if (evj) {
  const lines = readFileSync(P(evj), "utf8").trim().split("\n");
  run.check(
    "events.jsonl stored by OUR provider",
    true,
    `${lines.length} lines`,
  );
  run.check(
    "our events.jsonl ids == getEvents ids (non-ephemeral subset)",
    ev.every((e) => lines.some((l) => l.includes(e.id))),
    lines.length,
  );
}
run.check(
  "sqlite calls arrive without capability? (none declared)",
  !calls.some((c) => /sqlite/i.test(c)),
);
const hostHas = existsSync(
  `${process.env.HOME}/.copilot/session-state/${session.sessionId}`,
);
run.check(
  "host ~/.copilot/session-state NOT used for this session",
  !hostHas,
  hostHas,
);
const id = session.sessionId;
await session.disconnect();
const listed = await client
  .listSessions()
  .then((l) => l.some((s) => s.sessionId === id))
  .catch((e) => `err ${e.message}`);
run.note(`listSessions includes it: ${listed}`);
// resume through provider
const before = calls.length;
const rs = await client.resumeSession(id, {
  workingDirectory: run.workspace,
  permissions: { onRequest: approveAll },
  state: { createSessionFsProvider: () => provider },
});
const t2 = await turn(run, rs, "What did I ask you to say earlier? One word.");
run.check(
  "resume from our storage works and has history",
  /ok/i.test(t2.text),
  t2.text,
);
run.note(`calls during resume: ${calls.length - before}`);
await rs.disconnect();
await client.stop();
run.finish();
process.exit(0);
