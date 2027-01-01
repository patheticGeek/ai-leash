// Every behaviour AI Leash relies on, against the real harness and a mock model.
// A prompt "S:name" picks the scripted model turns for it.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { connect, INIT, ROOT, workspace } from "./client.ts";
import { type Part, type Reply, startMock } from "./mock-gemini.ts";

const ws = workspace("scenarios");
writeFileSync(join(ws.cwd, "AGENTS.md"), "MARKER_AGENTS_MD\n");
writeFileSync(join(ws.cwd, "a.txt"), "one\ntwo\n");
mkdirSync(join(ws.cwd, ".agents/agents"), { recursive: true });
const call = (name: string, args: unknown): Part => ({
  functionCall: { name, args },
});
const sh = (CommandLine: string, more = {}) =>
  call("run_command", {
    CommandLine,
    toolSummary: "Probe",
    WaitMsBeforeAsync: 10000,
    ...more,
  });
const done = [{ text: "DONE" }];
const turns: Record<string, Reply[]> = {
  shell: [[sh("echo out1; sleep 1; echo out2; pwd")], done],
  reject: [[sh("echo nope")], done],
  write: [
    [call("write_file", { Path: join(ws.cwd, "new.txt"), Content: "hello\n" })],
    done,
  ],
  edit: [
    [
      call("edit_file", {
        Path: join(ws.cwd, "a.txt"),
        Target: "two",
        Replacement: "2",
      }),
    ],
    done,
  ],
  steps: [
    [
      call("update_steps", {
        steps: [
          { title: "First", status: "in_progress" },
          { title: "Second", status: "pending" },
        ],
      }),
    ],
    done,
  ],
  ask: [
    [
      call("ask_question", {
        questions: [
          { question: "Which DB?", options: ["SQLite", "Postgres"] },
          { question: "Extras?", options: ["A", "B"], is_multi_select: true },
        ],
      }),
    ],
    done,
  ],
  plan: [
    [
      call("write_file", {
        Path: "PLAN_PATH",
        Content: "# Plan\n1. do\n",
        ArtifactMetadata: {
          Summary: "The plan",
          UserFacing: true,
          RequestFeedback: true,
        },
      }),
    ],
    done,
  ],
  mcp: [
    [
      call("call_mcp_tool", {
        ServerName: "ai-leash",
        ToolName: "spawn_sub_agent",
        Arguments: { task: "x" },
        toolSummary: "MCP",
      }),
    ],
    done,
  ],
  mcpDirect: [[call("mcp_ai-leash_spawn_sub_agent", { task: "x" })], done],
  slow: [{ slowText: Array.from({ length: 40 }, (_, i) => `t${i} `), ms: 250 }],
  steered: [done],
  slowshell: [[sh("sleep 30")], done],
  sub: [
    [
      call("invoke_subagent", {
        TypeName: "self",
        Role: "Child Prober",
        Prompt: "S:child",
      }),
    ],
    done,
    done,
    done,
  ],
  child: [[{ text: "CHILD SAYS HI" }]],
  limit: Array(20).fill({
    status: 429,
    body: {
      error: {
        code: 429,
        status: "RESOURCE_EXHAUSTED",
        message: "You exceeded your current daily quota",
        details: [
          {
            "@type": "type.googleapis.com/google.rpc.QuotaFailure",
            violations: [
              { quotaId: "GenerateRequestsPerDayPerProjectPerModel" },
            ],
          },
          {
            "@type": "type.googleapis.com/google.rpc.RetryInfo",
            retryDelay: "3600s",
          },
        ],
      },
    },
  }),
  text: [done],
};
const used: Record<string, number> = {};
let artifactDir = "";
const mock = await startMock((r) => {
  const all = JSON.stringify(r.body);
  artifactDir ||= /Artifact Directory Path: ([^\\"]+)/.exec(all)?.[1] ?? "";
  const users = (r.body.contents ?? [])
    .filter((c: any) => c.role === "user")
    .flatMap((c: any) => c.parts)
    .map((p: any) => p.text ?? "")
    .join("\n");
  const key = [...users.matchAll(/S:(\w+)/g)].at(-1)?.[1];
  if (!r.body.tools || !key || !turns[key]) return [{ text: "aux" }];
  const reply = turns[key][used[key] ?? 0] ?? done;
  used[key] = (used[key] ?? 0) + 1;
  return JSON.parse(
    JSON.stringify(reply).replace("PLAN_PATH", join(artifactDir, "plan.md")),
  );
});
let pick: "allow" | "reject" = "allow";
const handlers = {
  "session/request_permission": (p: any) => {
    const o =
      p.options.find((x: any) => x.kind.startsWith(pick)) ?? p.options[0];
    return {
      outcome: {
        outcome: "selected",
        optionId: o.optionId,
        _meta: { "sh.pgd.ai-leash": { feedback: "MARKER_FEEDBACK" } },
      },
    };
  },
  "elicitation/create": (p: any) => {
    const content: any = {};
    for (const [k, v] of Object.entries<any>(
      p.requestedSchema?.properties ?? {},
    )) {
      const first =
        v.enum?.[0] ??
        v.oneOf?.[0]?.const ??
        v.items?.enum?.[0] ??
        v.items?.anyOf?.[0]?.const ??
        "x";
      content[k] = v.type === "array" ? [first] : first;
    }
    return { action: "accept", content };
  },
  "terminal/create": () => ({ terminalId: "t1" }),
  "terminal/output": () => ({
    output: "CLIENT_TERMINAL",
    truncated: false,
    exitStatus: { exitCode: 0 },
  }),
  "terminal/wait_for_exit": () => ({ exitCode: 0 }),
  "terminal/release": () => ({}),
  "terminal/kill": () => ({}),
};
const report: string[] = [];
const out = (l: string, x: unknown, n = 2600) => {
  const s = `\n## ${l}\n${typeof x === "string" ? x : JSON.stringify(x)?.slice(0, n)}`;
  report.push(s);
  console.log(s);
};
const wait = (ms: number) => new Promise((f) => setTimeout(f, ms));
let c = connect(ws, mock.url, handlers);
await c.call("initialize", INIT);
const mcpServers = [
  {
    name: "ai-leash",
    command: process.execPath,
    args: [join(ROOT, "src/mcp-server.ts")],
    env: [],
  },
];
const s = await c.call("session/new", {
  cwd: ws.cwd,
  mcpServers,
  _meta: {
    antigravity: {
      systemPrompt: { append: "MARKER_APPEND" },
      eagerMcpServers: ["ai-leash"],
    },
  },
});
const sessionId = s.result.sessionId;
await wait(2000);
async function run(name: string, ms = 45000) {
  const from = c.events.length,
    reqs = mock.requests.length;
  const r = await c.call(
    "session/prompt",
    { sessionId, prompt: [{ type: "text", text: `S:${name}` }] },
    ms,
  );
  await wait(300);
  const ev = c.events
    .slice(from)
    .map((e) =>
      e.method === "session/update"
        ? e.params.update
        : { [e.method]: e.params },
    );
  out(
    name,
    {
      result: r.result ?? r.error ?? r,
      events: ev.filter(
        (e) =>
          !["usage_update", "available_commands_update"].includes(
            e.sessionUpdate,
          ),
      ),
    },
    4200,
  );
  return mock.requests.slice(reqs);
}
const first = await run("shell");
const sys = JSON.stringify(first.find((r) => r.body.tools)?.body ?? {});
out("system", {
  append: sys.includes("MARKER_APPEND"),
  agents: sys.includes("MARKER_AGENTS_MD"),
  mcpInstructions: sys.includes("MARKER_MCP_INSTRUCTIONS"),
  mcpToolSeen: sys.includes("MARKER_MCP_TOOL"),
  tools: (first.find((r) => r.body.tools)?.body.tools ?? []).flatMap((t: any) =>
    t.functionDeclarations.map((f: any) => f.name),
  ),
});
pick = "reject";
const rej = await run("reject");
out(
  "feedback reached model",
  String(JSON.stringify(rej.map((r) => r.body)).includes("MARKER_FEEDBACK")),
);
pick = "allow";
for (const n of ["write", "edit", "steps", "ask", "mcpDirect", "mcp", "sub"])
  await run(n);
for (const [configId, value] of [
  ["model", "gemini-4-carbon"],
  ["thought_level", "low"],
  ["mode", "plan"],
]) {
  const r = await c.call("session/set_config_option", {
    sessionId,
    configId,
    value,
  });
  out(
    `set ${configId}`,
    r.error ??
      r.result?.configOptions?.map((o: any) => `${o.id}=${o.currentValue}`),
  );
}
const planReq = await run("plan");
out(
  "model after switch",
  planReq.map(
    (r) =>
      `${r.url} ${JSON.stringify(r.body.generationConfig?.thinkingConfig)}`,
  ),
);
await c.call("session/set_config_option", {
  sessionId,
  configId: "mode",
  value: "default",
});
for (const n of ["slow", "slowshell"]) {
  const t = Date.now();
  setTimeout(() => c.notify("session/cancel", { sessionId }), 2000);
  await run(n);
  out(`cancel ${n}`, `${Date.now() - t}ms`);
}
{
  used.slow = 0;
  const p = run("slow");
  await wait(1500);
  const r2 = await c.call("session/prompt", {
    sessionId,
    prompt: [{ type: "text", text: "S:steered" }],
  });
  out("steer response", r2);
  await p;
}
await run("limit", 60000);
const n = mock.requests.length;
const compact = await c.call("session/prompt", {
  sessionId,
  prompt: [{ type: "text", text: "/compact" }],
});
out("compact", {
  compact,
  last: c.updates().slice(-4),
  modelCalls: mock.requests.length - n,
});
const agentMsg = c
  .updates()
  .find((u) => u.sessionUpdate === "agent_message_chunk")?.messageId;
const histOf = async (sid: string) => {
  const k = mock.requests.length;
  used.text = 0;
  await c.call("session/prompt", {
    sessionId: sid,
    prompt: [{ type: "text", text: "S:text" }],
  });
  const b = mock.requests.slice(k).find((r) => r.body.tools)?.body;
  const j = JSON.stringify(b?.contents ?? "");
  return {
    turns: b?.contents?.length,
    shell: j.includes("S:shell"),
    edit: j.includes("S:edit"),
    limit: j.includes("S:limit"),
    append: JSON.stringify(b?.systemInstruction ?? "").includes(
      "MARKER_APPEND",
    ),
  };
};
const f1 = await c.call("session/fork", { sessionId, cwd: ws.cwd, mcpServers });
out(
  "fork",
  f1.error ?? {
    id: f1.result?.sessionId,
    ...(await histOf(f1.result.sessionId)),
  },
);
const f2 = await c.call("session/fork", {
  sessionId,
  cwd: ws.cwd,
  mcpServers,
  _meta: { jetbrains: { air: { fork: { messageId: agentMsg } } } },
});
out(
  `fork at ${agentMsg}`,
  f2.error ?? {
    id: f2.result?.sessionId,
    ...(await histOf(f2.result.sessionId)),
  },
);
out("list", await c.call("session/list", { cwd: ws.cwd }));
await c.close();
c = connect(ws, mock.url, handlers);
await c.call("initialize", INIT);
let k = c.events.length;
const re = await c.call("session/resume", {
  sessionId,
  cwd: ws.cwd,
  mcpServers,
  _meta: { antigravity: { systemPrompt: { append: "MARKER_SECOND_APPEND" } } },
});
out("resume after restart", {
  error: re.error,
  replayed: c.events.slice(k).map((e) => e.params?.update?.sessionUpdate),
  ...(await histOf(sessionId)),
  second: JSON.stringify(
    mock.requests.at(-1)?.body.systemInstruction ?? "",
  ).includes("MARKER_SECOND_APPEND"),
});
await c.call("session/close", { sessionId });
k = c.events.length;
const ld = await c.call("session/load", { sessionId, cwd: ws.cwd, mcpServers });
const cnt: Record<string, number> = {};
for (const e of c.events.slice(k)) {
  const u = e.params?.update?.sessionUpdate;
  cnt[u] = (cnt[u] ?? 0) + 1;
}
out("load", { error: ld.error, replay: cnt });
out("files", {
  a: readFileSync(join(ws.cwd, "a.txt"), "utf8"),
  created: existsSync(join(ws.cwd, "new.txt")),
});
writeFileSync(join(ws.run, "report.md"), report.join("\n"));
writeFileSync(
  join(ws.run, "model-requests.json"),
  JSON.stringify(mock.requests),
);
console.log(ws.run);
await c.close();
mock.close();
process.exit(0);
