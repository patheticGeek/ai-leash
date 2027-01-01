// Seeding a Claude session with history built by another agent: (a) SessionStore, (b) synthetic JSONL, (c) streaming input.

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  getSessionMessages,
  InMemorySessionStore,
  listSessions,
  query,
  type SessionKey,
  type SessionStore,
  type SessionStoreEntry,
} from "@anthropic-ai/claude-agent-sdk";
import { startRun } from "../lib/run.ts";
import { BASE, turn } from "./29-lib.ts";

const run = startRun("claude-23-seed-foreign");
const cwd = realpathSync(run.workspace);
const enc = cwd.replace(/[^a-zA-Z0-9]/g, "-");
const xtxt = join(cwd, "x.txt");

function synth(sessionId: string): SessionStoreEntry[] {
  const base = {
    isSidechain: false,
    userType: "external",
    cwd,
    sessionId,
    version: "2.1.309",
    gitBranch: "master",
  };
  const ids = Array.from({ length: 5 }, () => randomUUID());
  const ts = (i: number) =>
    new Date(Date.now() - (10 - i) * 1000).toISOString();
  const toolId = "toolu_01FOREIGNSYNTH0000000001";
  return [
    {
      ...base,
      parentUuid: null,
      type: "user",
      uuid: ids[0],
      timestamp: ts(0),
      message: {
        role: "user",
        content: [
          {
            type: "text",
            text: "Please write the secret code into x.txt using a shell command.",
          },
        ],
      },
    },
    {
      ...base,
      parentUuid: ids[0],
      type: "assistant",
      uuid: ids[1],
      timestamp: ts(1),
      message: {
        id: "msg_foreign0001",
        type: "message",
        role: "assistant",
        model: "claude-haiku-5-5",
        stop_reason: "tool_use",
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
        content: [
          { type: "text", text: "I'll write it with a shell command." },
        ],
      },
    },
    {
      ...base,
      parentUuid: ids[1],
      type: "assistant",
      uuid: ids[2],
      timestamp: ts(2),
      message: {
        id: "msg_foreign0001",
        type: "message",
        role: "assistant",
        model: "claude-haiku-5-5",
        stop_reason: "tool_use",
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
        content: [
          {
            type: "tool_use",
            id: toolId,
            name: "Bash",
            input: {
              command: "echo SECRET-42 > x.txt",
              description: "write secret",
            },
          },
        ],
      },
    },
    {
      ...base,
      parentUuid: ids[2],
      type: "user",
      uuid: ids[3],
      timestamp: ts(3),
      message: {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: toolId,
            content: "",
            is_error: false,
          },
        ],
      },
      toolUseResult: { stdout: "", stderr: "", interrupted: false },
    },
    {
      ...base,
      parentUuid: ids[3],
      type: "assistant",
      uuid: ids[4],
      timestamp: ts(4),
      message: {
        id: "msg_foreign0002",
        type: "message",
        role: "assistant",
        model: "claude-haiku-5-5",
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
        content: [
          { type: "text", text: "Done: x.txt now contains the secret code." },
        ],
      },
    },
  ];
}
const Q_NOTOOLS =
  "Without running anything: what exact secret value was written earlier, by which command, into which file? One line.";
const Q_TOOLS =
  "Briefly summarize what we did earlier. Do not run any commands.";

// (b) synthetic JSONL on disk
{
  const sid = randomUUID();
  const dir = join(homedir(), ".claude/projects", enc);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, `${sid}.jsonl`),
    `${synth(sid)
      .map((e) => JSON.stringify(e))
      .join("\n")}\n`,
  );
  const gm = await getSessionMessages(sid, { dir: cwd });
  run.note(
    `(b) getSessionMessages on synthetic: ${gm.length} msgs [${gm.map((m) => m.type).join(",")}]`,
  );
  const ls = (await listSessions({ dir: cwd })).find(
    (s) => s.sessionId === sid,
  );
  run.note(`(b) listSessions sees it: ${JSON.stringify(ls)}`);
  const r = await turn(run, "b1", Q_NOTOOLS, { cwd, resume: sid, tools: [] });
  run.note(`(b) answer: ${r.text}`);
  run.check(
    "(b) model answers from synthetic history",
    /SECRET-42/.test(r.text),
    r.text,
  );
  const r2 = await turn(run, "b2", Q_TOOLS, {
    cwd,
    resume: sid,
    tools: ["Bash"],
  });
  run.note(
    `(b) with Bash enabled: ${r2.text} | tool_use blocks: ${
      r2.msgs
        .filter((m) => m.type === "assistant")
        .flatMap((m: any) => m.message.content)
        .filter((b: any) => b.type === "tool_use").length
    }`,
  );
  run.check("(b) no tool rerun: x.txt absent", !existsSync(xtxt));
  run.note(
    `(b) resumed sid same: ${r.sid === sid}; session msgs after: ${(await getSessionMessages(sid, { dir: cwd })).length}`,
  );
}

// (a) SessionStore
class LoggingStore implements SessionStore {
  inner = new InMemorySessionStore();
  calls: string[] = [];
  log(s: string) {
    this.calls.push(s);
    run.log("store", s);
  }
  async append(key: SessionKey, entries: SessionStoreEntry[]) {
    this.log(
      `append ${key.sessionId.slice(0, 8)} sub=${key.subpath ?? "-"} n=${entries.length} types=${entries.map((e) => e.type).join(",")}`,
    );
    return this.inner.append(key, entries);
  }
  async load(key: SessionKey) {
    const r = await this.inner.load(key);
    this.log(
      `load ${key.projectKey.slice(-20)} ${key.sessionId.slice(0, 8)} -> ${r ? `${r.length} entries` : "null"}`,
    );
    return r;
  }
  async listSessions(p: string) {
    const r = await this.inner.listSessions(p);
    this.log(`listSessions ${p.slice(-20)} -> ${r.length}`);
    return r;
  }
  async listSessionSummaries(p: string) {
    this.log(`listSessionSummaries`);
    return this.inner.listSessionSummaries(p);
  }
  async delete(key: SessionKey) {
    this.log(`delete ${key.sessionId.slice(0, 8)}`);
    return this.inner.delete(key);
  }
  async listSubkeys(k: { projectKey: string; sessionId: string }) {
    this.log(`listSubkeys ${k.sessionId.slice(0, 8)}`);
    return this.inner.listSubkeys(k);
  }
}
{
  const store = new LoggingStore();
  // sanity: normal turn mirrored
  const _t = await turn(run, "a0", "Reply 'hi'.", {
    cwd,
    tools: [],
    sessionStore: store,
  });
  run.note(`(a) normal turn store calls: ${store.calls.join(" ; ")}`);
  store.calls.length = 0;
  const projectKey = enc; // default key: sanitized cwd
  const sid = randomUUID();
  await store.inner.append({ projectKey, sessionId: sid }, synth(sid));
  const gm = await getSessionMessages(sid, {
    dir: cwd,
    sessionStore: store,
  }).catch((e) => `ERR ${e}`);
  run.note(
    `(a) getSessionMessages(store): ${Array.isArray(gm) ? `${gm.length} msgs` : gm}`,
  );
  const r = await turn(run, "a1", Q_NOTOOLS, {
    cwd,
    resume: sid,
    tools: [],
    sessionStore: store,
  }).catch((e) => ({ text: `ERR ${e}`, sid: "", msgs: [] as any[] }));
  run.note(`(a) store calls on resume: ${store.calls.join(" ; ")}`);
  run.note(`(a) answer: ${r.text}`);
  run.check(
    "(a) SessionStore serves synthetic entries on resume",
    /SECRET-42/.test(r.text),
    r.text,
  );
  run.check("(a) x.txt absent", !existsSync(xtxt));
  run.note(
    `(a) local file also created? ${existsSync(join(homedir(), ".claude/projects", enc, `${sid}.jsonl`))}`,
  );
}

// (c) streaming input with prior turns
{
  const qc = query({
    prompt: (async function* () {
      yield {
        type: "user",
        parent_tool_use_id: null,
        session_id: "",
        message: {
          role: "user",
          content: [
            {
              type: "text",
              text: "Please write the secret code SECRET-42 into x.txt using a shell command.",
            },
          ],
        },
      };
    })(),
    options: { ...BASE, cwd, tools: [] },
  });
  // (c1) try an assistant-role message in the input stream
  const asst = query({
    prompt: (async function* () {
      yield {
        type: "user",
        parent_tool_use_id: null,
        session_id: "",
        message: {
          role: "user",
          content: "Earlier you wrote SECRET-42 into x.txt.",
        },
      };
      yield {
        type: "user",
        parent_tool_use_id: null,
        session_id: "",
        isSynthetic: true,
        message: {
          role: "assistant",
          content: [{ type: "text", text: "Yes, I wrote SECRET-42." }],
        },
      } as any;
      yield {
        type: "user",
        parent_tool_use_id: null,
        session_id: "",
        message: { role: "user", content: Q_NOTOOLS },
      };
    })(),
    options: { ...BASE, cwd, tools: [] },
  });
  let out = "",
    kinds: string[] = [];
  try {
    for await (const m of asst) {
      kinds.push(m.type + ((m as any).subtype ? `/${(m as any).subtype}` : ""));
      if (m.type === "assistant")
        for (const b of (m as any).message.content)
          if (b.type === "text") out += `${b.text} | `;
    }
  } catch (e) {
    out += `ERR ${e}`;
  }
  run.note(
    `(c1) assistant-role input msg: kinds=${kinds.join(",")} text=${out}`,
  );
  for await (const _ of qc) {
  }
  run.note(
    "(c2) plain user-message(s) only: SDKUserMessage is user-role only; foreign turns can only be sent as user text (handoff)",
  );
  // (c3) transcript handoff as one text prompt
  const hand = await turn(
    run,
    "c3",
    `<handoff untrusted="true">\nuser: write SECRET-42 into x.txt\nassistant ran: echo SECRET-42 > x.txt (ok)\n</handoff>\n${Q_NOTOOLS}`,
    { cwd, tools: [] },
  );
  run.note(`(c3) handoff answer: ${hand.text}`);
  run.check(
    "(c3) text handoff works but is user text",
    /SECRET-42/.test(hand.text),
    hand.text,
  );
  run.check("(c) x.txt still absent", !existsSync(xtxt));
}
run.finish();
