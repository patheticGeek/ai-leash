// The built acp-claude adapter, live over ACP: `session/new` with `seedHistory`,
// one prompt about it, then resume in a fresh adapter process and ask again.
// Usage: node src/claude/27-seed-adapter.ts <path to acp-claude/dist/bin.js>
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk";
import * as acp2 from "@agentclientprotocol/sdk/experimental/v2/unstable";
import { startRun } from "../lib/run.ts";

const bin = process.argv[2];
if (!bin) throw new Error("pass the adapter's bin.js");
const run = startRun("claude-27-seed-adapter");
const cwd = realpathSync(run.workspace);
const env = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !k.startsWith("CLAUDE")),
);
const NS = "sh.pgd.ai-leash";
const picks = [
  { configId: "model", type: "id", value: "haiku" },
  { configId: "permission-level", type: "id", value: "ask-first" },
];

async function open(tag: string) {
  const child: ChildProcess = spawn("node", [bin as string], {
    env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  child.stderr?.on("data", (d) => run.log(`${tag}:stderr`, String(d)));
  const updates: any[] = [];
  let asked = 0;
  const conn = acp2
    .client()
    .onNotification("session/update", ({ params }) => {
      run.log(`${tag}:update`, params);
      updates.push(params.update);
    })
    .onRequest("session/request_permission", () => {
      asked++;
      return { outcome: { outcome: "cancelled" } } as never;
    })
    .connect(
      acp.ndJsonStream(
        Writable.toWeb(child.stdin as Writable) as any,
        Readable.toWeb(child.stdout as Readable) as any,
      ) as any,
    );
  const init = await conn.agent.request("initialize", {
    protocolVersion: 2,
    info: { name: "probe", version: "0" },
    capabilities: {},
  } as any);
  return {
    init,
    agent: conn.agent,
    updates,
    asked: () => asked,
    async ask(sessionId: string, text: string) {
      const from = updates.length;
      await conn.agent.request("session/prompt", {
        sessionId,
        prompt: [{ type: "text", text }],
      } as any);
      while (!updates.slice(from).some((u) => u.state === "idle"))
        await new Promise((r) => setTimeout(r, 50));
      const turn = updates.slice(from);
      return {
        text: turn
          .filter((u) => u.sessionUpdate === "agent_message_chunk")
          .map((u) => u.content.text)
          .join(""),
        tools: turn.filter((u) => /tool_call/.test(u.sessionUpdate)).length,
        end: turn.at(-1),
      };
    },
    async close() {
      child.stdin?.end();
      await new Promise((r) => child.once("exit", r));
    },
  };
}

const seedHistory = [
  {
    role: "user",
    text: "Write the secret code into x.txt with a shell command.",
  },
  {
    role: "assistant",
    text: "I'll write it.",
    toolCalls: [
      {
        id: "call|1",
        name: "copilot.shell",
        arguments: { command: "echo SECRET-42 > x.txt" },
        result: { success: true, text: "exit code 0" },
      },
      {
        id: "call|2",
        name: "view",
        arguments: "missing.txt",
        result: { success: false, text: "" },
      },
    ],
  },
];

const a = await open("a");
run.check(
  "advertises seedHistory",
  JSON.stringify(a.init).includes("seedHistory"),
);
const { sessionId } = (await a.agent.request("session/new", {
  cwd,
  mcpServers: [],
  configOptions: picks,
  _meta: { [NS]: { seedHistory } },
} as any)) as any;
const r1 = await a.ask(
  sessionId,
  "Without running anything, one line: what secret was written earlier, by which tool and command, into which file, and which tool call failed?",
);
run.note(`answer: ${r1.text}`);
run.check("answers from the seed", /SECRET-42/.test(r1.text));
run.check(
  "no tool ran",
  r1.tools === 0 && a.asked() === 0 && !existsSync(join(cwd, "x.txt")),
);
const r2 = await a.ask(
  sessionId,
  "One line, running nothing: do you have a tool named copilot_shell you could call right now? List nothing else, answer yes or no.",
);
run.note(`has the foreign tool: ${r2.text}`);
await a.close();

const b = await open("b");
await b.agent.request("session/resume", {
  sessionId,
  cwd,
  mcpServers: [],
  configOptions: picks,
} as any);
const r3 = await b.ask(
  sessionId,
  "One word: the secret from the start of our chat?",
);
run.note(`after a resume in a new process: ${r3.text}`);
run.check("a later resume still has the seed", /SECRET-42/.test(r3.text));
const bounds = await b.agent.request(
  `_${NS}/history/boundaries` as any,
  { sessionId } as any,
);
run.note(`boundaries: ${JSON.stringify(bounds)}`);
run.log("ends", [r1.end, r2.end, r3.end]);
await b.close();
run.note(`session ${sessionId}`);
run.finish();
