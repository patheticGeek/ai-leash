// Real account, real model (spends a little quota): whose sub-agent does it
// use, does resume work, does usage move? node src/04-live.ts
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { connect, INIT, ROOT, workspace } from "./client.ts";

const quota = () =>
  JSON.parse(
    execFileSync("agy", ["usage", "--json"], { encoding: "utf8" }),
  ).command.data.groups.flatMap((g: any) =>
    g.buckets.map(
      (b: any) =>
        `${g.name}/${b.window} ${b.remaining_fraction} resets ${b.reset_time}`,
    ),
  );
const guide =
  "You run inside AI Leash. For any sub-agent or delegation, use the ai-leash MCP server's spawn_sub_agent tool, never your built-in invoke_subagent, define_subagent, swarm or run_workflow: the user can't see those.";
const ask =
  "The codeword is PELICAN; remember it. Delegate this to a sub-agent and report its answer: read notes.txt and count its lines.";
const variants = {
  plain: { meta: undefined, prefix: "" },
  promptOnly: { meta: undefined, prefix: `${guide}\n\n` },
  meta: {
    meta: {
      antigravity: {
        systemPrompt: { append: guide },
        eagerMcpServers: ["ai-leash"],
      },
    },
    prefix: "",
  },
};
console.log("quota before", quota());
const run = async (name: keyof typeof variants, trial: number) => {
  const ws = workspace(`live-${name}-${trial}`, true);
  writeFileSync(join(ws.cwd, "notes.txt"), "a\nb\nc\n");
  const on = {
    "session/request_permission": (p: any) => ({
      outcome: { outcome: "selected", optionId: p.options[0].optionId },
    }),
  };
  const mcpServers = [
    {
      name: "ai-leash",
      command: process.execPath,
      args: [join(ROOT, "src/mcp-server.ts")],
      env: [],
    },
  ];
  const v = variants[name];
  let c = connect(ws, "", on);
  await c.call("initialize", INIT);
  const s = await c.call("session/new", {
    cwd: ws.cwd,
    mcpServers,
    ...(v.meta ? { _meta: v.meta } : {}),
  });
  if (s.error || s.timeout) return console.log(name, trial, "new failed", s);
  const sessionId = s.result.sessionId;
  await new Promise((f) => setTimeout(f, 1500));
  const r = await c.call(
    "session/prompt",
    { sessionId, prompt: [{ type: "text", text: v.prefix + ask }] },
    50000,
  );
  const tools = c
    .updates()
    .filter((u) => u.sessionUpdate === "tool_call")
    .map((u) =>
      u.name === "call_mcp_tool"
        ? `call_mcp_tool:${u.rawInput?.ToolName}`
        : u.name,
    );
  console.log(
    name,
    trial,
    "tools:",
    tools.join(" > ") || "none",
    "|",
    JSON.stringify(r.result ?? r.error ?? r),
  );
  await c.close();
  if (trial !== 1) return;
  c = connect(ws, "", on);
  await c.call("initialize", INIT);
  const l = await c.call("session/load", {
    sessionId,
    cwd: ws.cwd,
    mcpServers,
  });
  const from = c.events.length;
  await c.call(
    "session/prompt",
    {
      sessionId,
      prompt: [{ type: "text", text: "What was the codeword? One word." }],
    },
    30000,
  );
  const text = c.events
    .slice(from)
    .map((e) => e.params?.update)
    .filter((u) => u?.sessionUpdate === "agent_message_chunk")
    .map((u) => u.content.text)
    .join("");
  console.log(
    name,
    "resumed in a new process:",
    l.error ?? "ok",
    "| answer:",
    text.trim().slice(0, 80),
  );
  await c.close();
};
await Promise.all(
  (["plain", "promptOnly", "meta"] as const).flatMap((n) => [
    run(n, 1),
    run(n, 2),
  ]),
);
console.log("quota after", quota());
process.exit(0);
