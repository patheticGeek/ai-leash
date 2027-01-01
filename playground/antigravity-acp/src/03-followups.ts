// Follow-ups, one per run: node src/03-followups.ts <mcp|lazy|stream|daemon|compact|notools|deny|usage|dirs>
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { connect, INIT, ROOT, workspace } from "./client.ts";
import { type Part, startMock } from "./mock-gemini.ts";

const which = process.argv[2];
const ws = workspace(which);
const call = (name: string, args: unknown): Part => ({
  functionCall: { name, args },
});
const sh = (CommandLine: string, more = {}) =>
  call("run_command", {
    CommandLine,
    toolSummary: "Probe",
    WaitMsBeforeAsync: 8000,
    ...more,
  });
const script: Record<string, Part> = {
  mcp: call("mcp_ai-leash_spawn_sub_agent", {
    task: "x",
    toolSummary: "Spawn",
  }),
  lazy: call("call_mcp_tool", {
    ServerName: "ai-leash",
    ToolName: "spawn_sub_agent",
    Arguments: { task: "x" },
    toolSummary: "Spawn",
  }),
  stream: sh("for i in 1 2 3 4; do echo line$i; sleep 1; done"),
  daemon: sh("sleep 60", { IsDaemon: true, WaitMsBeforeAsync: 500 }),
  notools: call("invoke_subagent", {
    TypeName: "self",
    Role: "Child",
    Prompt: "hi",
  }),
  deny: call("invoke_subagent", {
    TypeName: "self",
    Role: "Child",
    Prompt: "hi",
  }),
};
const flags: string[] = [];
if (which === "notools") {
  mkdirSync(join(ws.home, ".gemini/config/agents"), { recursive: true });
  writeFileSync(
    join(ws.home, ".gemini/config/agents/leash.md"),
    "---\nname: leash\ndescription: AI Leash main agent\nmainAgent: true\nsubagent: false\ntools: [read_file, edit_file, write_file, run_command, manage_task, search_web, update_steps, ask_question]\n---\nMARKER_AGENT_BODY\n",
  );
  flags.push("--agent", "leash");
}
if (which === "deny") {
  mkdirSync(join(ws.home, ".gemini/config"), { recursive: true });
  writeFileSync(
    join(ws.home, ".gemini/config/hooks.json"),
    JSON.stringify({
      leash: {
        PreToolUse: [
          {
            matcher: "invoke_subagent|define_subagent|swarm|run_workflow",
            hooks: [
              {
                type: "command",
                command: `echo '{"decision":"deny","reason":"MARKER_HOOK_DENY use spawn_sub_agent"}'`,
              },
            ],
          },
        ],
      },
    }),
  );
}
let acted = false;
const mock = await startMock((r) => {
  if (!r.body.tools || acted || !script[which])
    return [{ text: "SUMMARY OR REPLY" }];
  acted = true;
  return [script[which]];
});
const c = connect(
  ws,
  mock.url,
  {
    "session/request_permission": (p: any) => ({
      outcome: { outcome: "selected", optionId: p.options[0].optionId },
    }),
  },
  flags,
);
await c.call("initialize", INIT);
const eager = which === "lazy" ? {} : { eagerMcpServers: ["ai-leash"] };
const s = await c.call("session/new", {
  cwd: ws.cwd,
  mcpServers: [
    {
      name: "ai-leash",
      command: process.execPath,
      args: [join(ROOT, "src/mcp-server.ts")],
      env: [],
    },
  ],
  _meta: {
    antigravity: { systemPrompt: { append: "MARKER_APPEND" }, ...eager },
  },
});
if (s.error) console.log("new", s.error);
const sessionId = s.result?.sessionId;
await new Promise((f) => setTimeout(f, 1500));
const t0 = Date.now();
const say = async (text: string) => {
  const r = await c.call(
    "session/prompt",
    { sessionId, prompt: [{ type: "text", text }] },
    30000,
  );
  console.log(
    which,
    text,
    `${Date.now() - t0}ms`,
    JSON.stringify(r.result ?? r.error ?? r),
  );
};
await say("go");
if (which === "compact") {
  await say("again");
  await say("/compact");
  await say("after");
}
if (which === "usage") await say("/usage");
await new Promise((f) => setTimeout(f, 500));
const lines = readFileSync(join(ws.run, "acp.jsonl"), "utf8")
  .trim()
  .split("\n")
  .map((l) => JSON.parse(l))
  .filter((e) => e.dir === "in" && e.m.method && e.t >= t0 - 10);
for (const { t, m } of lines) {
  const u = m.params?.update ?? { [m.method]: m.params };
  if (u.sessionUpdate === "available_commands_update") continue;
  console.log(
    `  +${t - t0}`,
    JSON.stringify({ ...u, args: undefined, rawInput: undefined }).slice(
      0,
      700,
    ),
  );
}
const main = mock.requests.filter((r) => r.body.tools);
const j = JSON.stringify(main.at(-1)?.body ?? {});
console.log(
  "  tools",
  (main.at(-1)?.body.tools ?? [])
    .flatMap((t: any) => t.functionDeclarations.map((f: any) => f.name))
    .join(","),
);
for (const k of [
  "MARKER_APPEND",
  "MARKER_AGENT_BODY",
  "MARKER_MCP_INSTRUCTIONS",
  "MARKER_MCP_TOOL",
  "MCP_RESULT",
  "MARKER_HOOK_DENY",
  "instructions.md",
])
  console.log("  ", k, j.includes(k));
writeFileSync(
  join(ws.run, "model-requests.json"),
  JSON.stringify(mock.requests),
);
console.log(
  "  system prompt chars",
  JSON.stringify(main.at(-1)?.body.systemInstruction ?? "").length,
);
await c.close();
mock.close();
process.exit(0);
