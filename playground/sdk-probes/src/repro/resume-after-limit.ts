// Repro: resume a COPY of a real sub-agent session whose last turn hit the
// usage limit, through our actual adapter engine, and log everything.
// Usage: node src/repro/resume-after-limit.ts <source-session-id> [model]

import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import {
  forkSession,
  getSessionMessages,
  listSessions,
  query,
} from "@anthropic-ai/claude-agent-sdk";
import {
  ClaudeEngine,
  parseSettings,
} from "../../../../packages/acp-claude/dist/index.js";
import { startRun } from "../lib/run.ts";

const [src, model] = process.argv.slice(2);
const run = startRun("repro-resume-after-limit");
const cwd = resolve(import.meta.dirname, "../../../..");
const dir = join(
  homedir(),
  ".claude/projects",
  cwd.replace(/[^a-zA-Z0-9]/g, "-"),
);
const copy = randomUUID();
writeFileSync(
  join(dir, `${copy}.jsonl`),
  readFileSync(join(dir, `${src}.jsonl`), "utf8").replaceAll(src, copy),
);
run.note(`copy ${copy}`);
const t0 = Date.now();
const ts = () => `${((Date.now() - t0) / 1000).toFixed(2)}s`;

const sdk = {
  query: (params: any) => {
    const q = query(params);
    const it = q[Symbol.asyncIterator].bind(q);
    (q as any)[Symbol.asyncIterator] = () => {
      const inner = it();
      return {
        async next() {
          try {
            const r = await inner.next();
            if (r.done) console.log(`${ts()} SDK STREAM DONE`);
            else {
              const m: any = r.value;
              if (m.type !== "stream_event")
                console.log(
                  `${ts()} sdk ${m.type}/${m.subtype ?? ""} ${JSON.stringify(m).slice(0, 400)}`,
                );
              run.log("sdk", m);
            }
            return r;
          } catch (e) {
            console.log(`${ts()} SDK STREAM THREW ${e}`);
            throw e;
          }
        },
        return: inner.return?.bind(inner),
      };
    };
    return q;
  },
  listSessions,
  getSessionMessages,
  forkSession,
};
const engine = new ClaudeEngine({
  sdk: sdk as any,
  version: "repro",
  settings: parseSettings([]),
  log: (l: string) => {
    console.log(`${ts()} LOG ${l}`);
    run.log("log", l);
  },
});
const host = {
  emit: (e: any) => {
    if (e.type !== "message_chunk" && e.type !== "thought_chunk")
      console.log(`${ts()} emit ${JSON.stringify(e).slice(0, 300)}`);
    run.log("emit", e);
  },
  requestPermission: async () => ({ outcome: "rejected" }),
  askPermission: async () => ({ decision: { outcome: "rejected" } }),
  elicit: async () => ({ action: "cancel" }),
  configChanged: () => {},
  permissionLevelChanged: () => {},
};
const session: any = await engine.resumeSession(
  copy,
  {
    cwd,
    permissionLevel: process.env.LEVEL ?? "ask-first",
    mcpServers: [],
    clientSubAgents: true,
    clientMessaging: true,
    ...(model ? { configPicks: { model } } : {}),
  } as any,
  host as any,
);
console.log(`${ts()} resumed`);
if (process.env.SWITCH) {
  await session.setPermissionLevel("full-access");
  console.log(`${ts()} switched to full-access (restarted query)`);
}
const end = await session.prompt([
  { type: "text", text: "Reply with just the word OK. Do not use any tools." },
]);
console.log(`${ts()} TURN END ${JSON.stringify(end)}`);
setTimeout(() => process.exit(0), 3000);
