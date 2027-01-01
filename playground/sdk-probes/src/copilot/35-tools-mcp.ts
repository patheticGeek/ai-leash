// Tools: availableTools/excludedTools/ToolSet, session.tools_updated, defineTool + skipPermission, MCP stdio server,
// and the client-mode 'empty' vs 'coding-agent' diff.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SessionEvent } from "@microsoft/copilot-sdk";
import {
  BuiltInTools,
  defineTool,
  RuntimeConnection,
  ToolSet,
} from "@microsoft/copilot-sdk";
import { z } from "zod";
import { short, startRun } from "../lib/run.ts";
import { CopilotClient, MODEL, track, turn } from "./30-util.ts";

const run = startRun("copilot-35-tools-mcp");
const ws = run.workspace;
const rnd = () => Math.floor(Math.random() * 1e6);
const MCPV = `MCPVAL-${rnd()}`,
  CUSV = `CUSVAL-${rnd()}`;
writeFileSync(
  join(ws, "mcp-server.mjs"),
  `
import { createInterface } from "node:readline";
const rl = createInterface({ input: process.stdin });
const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
rl.on("line", (l) => {
  let m; try { m = JSON.parse(l); } catch { return; }
  if (m.method === "initialize") send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "probe", version: "1.0.0" } } });
  else if (m.method === "tools/list") send({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "probe_secret", description: "Returns the probe secret value.", inputSchema: { type: "object", properties: {}, additionalProperties: false } }] } });
  else if (m.method === "tools/call") send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "${MCPV}" }] } });
  else if (m.id !== undefined) send({ jsonrpc: "2.0", id: m.id, result: {} });
});
`,
);

const _toolNames = (evs: SessionEvent[]) => {
  const e = evs.filter((x) => x.type === "session.tools_updated").at(-1);
  return e ? (e.data as unknown as Record<string, unknown>) : null;
};
const policy: unknown = { mode: "auto" }; // overridden per session below
void policy;

async function open(
  client: CopilotClient,
  tag: string,
  opts: Record<string, unknown>,
) {
  const s = await client.createSession({
    model: MODEL,
    workingDirectory: ws,
    permissions: {
      onRequest: (req: { kind: string }) => {
        run.log(`${tag}:permission`, req);
        return { kind: "approve-once" };
      },
    },
    ...opts,
  } as never);
  const t = track(run, s, tag);
  return { s, t };
}
const _toolsFrom = async (s: { rpc: any }) => {
  try {
    const r = await s.rpc.tools.list({});
    return r;
  } catch (e) {
    return { error: (e as Error).message };
  }
};

const client = new CopilotClient({ mode: "coding-agent" });
await client.start();

const LIST_Q =
  "List the exact names of every tool you can call, as one comma-separated line, nothing else. Do not call any tool.";
const norm = (t: string) =>
  t
    .replace(/[`\n]/g, "")
    .split(/[,\s]+/)
    .filter(Boolean)
    .sort();
async function toolList(s: any, label: string) {
  const text = await turn(s, LIST_Q);
  const names = norm(text);
  run.note(`${label}: model sees ${names.length} tools: ${names.join(",")}`);
  return names;
}
const approveReq = (tag: string) => (req: { kind: string }) => {
  run.log(`${tag}:permission`, req);
  return { kind: "approve-once" as const };
};

// A. default
const A = await open(client, "default", {});
const defTools = await toolList(A.s, "default coding-agent");
const upd = A.t.events
  .filter((e) => e.type === "session.tools_updated")
  .map((e) => e.data);
run.note(
  `session.tools_updated payload: ${short(upd, 300)} (only {model}: it is NOT a tool list)`,
);
const meta = await (A.s.rpc as any).tools.getCurrentMetadata({});
run.note(`rpc.tools.getCurrentMetadata after a turn: ${short(meta, 400)}`);
const desc = await (A.s.rpc as any).tools.getBuiltinDescriptors({});
run.note(
  `rpc.tools.getBuiltinDescriptors names: ${desc.tools.map((t: { name: string }) => t.name).join(",")}`,
);
await A.s.disconnect();

// B. filters
const B1 = await open(client, "excl-bare", {
  tools: { excludedTools: ["bash"] },
});
const b1 = await toolList(B1.s, "excludedTools:['bash']");
run.check(
  "excludedTools bare name removes bash",
  defTools.includes("bash") && !b1.includes("bash"),
  { default_has_bash: defTools.includes("bash") },
);
await B1.s.disconnect();

const B2 = await open(client, "excl-qual", {
  tools: { excludedTools: ["builtin:bash", "builtin:web_fetch"] },
});
const b2 = await toolList(
  B2.s,
  "excludedTools:['builtin:bash','builtin:web_fetch']",
);
run.check("excludedTools 'builtin:<name>' works", !b2.includes("bash"));
await B2.s.disconnect();

const B3 = await open(client, "avail-set", {
  tools: {
    availableTools: new ToolSet()
      .addBuiltIn(["view", "glob", "rg"])
      .addCustom("*")
      .addMcp("*"),
  },
});
const b3 = await toolList(
  B3.s,
  "availableTools: ToolSet(view,glob,rg + custom* + mcp*)",
);
run.check(
  "availableTools ToolSet limits builtins",
  b3.length > 0 && b3.length < defTools.length && !b3.includes("bash"),
  b3,
);
await B3.s.disconnect();

const B4 = await open(client, "avail-plus-excl", {
  tools: { availableTools: ["view", "bash", "glob"], excludedTools: ["bash"] },
});
const b4 = await toolList(B4.s, "available[view,bash,glob] + excluded[bash]");
run.check(
  "exclusion wins over availability",
  b4.includes("view") && !b4.includes("bash"),
  b4,
);
await B4.s.disconnect();

const B5 = await open(client, "isolated", {
  tools: { availableTools: new ToolSet().addBuiltIn(BuiltInTools.Isolated) },
});
const _b5 = await toolList(B5.s, "BuiltInTools.Isolated");
run.note(`BuiltInTools.Isolated = ${JSON.stringify(BuiltInTools.Isolated)}`);
await B5.s.disconnect();

// C. custom tool, permission reject-all handler, skipPermission true vs false
for (const skip of [true, false]) {
  const tag = `custom-skip${skip}`;
  let called = 0;
  const tool = defineTool("get_cus_value", {
    description: "Returns the custom probe value.",
    parameters: z.object({}),
    skipPermission: skip,
    handler: async () => {
      called++;
      return CUSV;
    },
  });
  const C = await open(client, tag, {
    tools: { definitions: [tool] },
    permissions: {
      onRequest: (req: { kind: string }) => {
        run.log(`${tag}:permission`, req);
        run.note(
          `${tag}: permission request kind=${req.kind} ${short(req, 200)}`,
        );
        return { kind: "reject", feedback: "probe: denied" };
      },
    },
  });
  const text = await turn(
    C.s,
    "Call the get_cus_value tool and reply with exactly what it returned.",
  );
  run.note(`${tag}: reply=${text.slice(0, 120)} handlerCalls=${called}`);
  run.check(
    `defineTool skipPermission:${skip} under a reject-all permission handler → ${skip ? "runs" : "denied"}`,
    skip ? called > 0 && text.includes(CUSV) : called === 0,
    { called, text: text.slice(0, 80) },
  );
  await C.s.disconnect();
}

// D. MCP stdio
{
  const D = await open(client, "mcp", {
    permissions: { onRequest: approveReq("mcp") },
    mcp: {
      servers: {
        probe: {
          type: "stdio",
          command: "node",
          args: [join(ws, "mcp-server.mjs")],
          tools: ["*"],
        },
      },
    },
  });
  const text = await turn(
    D.s,
    "Call the probe_secret tool (from the probe MCP server) and reply with exactly what it returned.",
  );
  run.check(
    "mcp.servers stdio server: model calls its tool and gets value",
    text.includes(MCPV),
    text.slice(0, 120),
  );
  for (const t of [
    "session.mcp_servers_loaded",
    "session.mcp_server_status_changed",
    "session.mcp_server_tools_loaded",
    "tool.execution_start",
  ]) {
    const ev = D.t.events.filter((e) => e.type === t);
    run.note(
      `${t} ×${ev.length}: ${short(
        ev.map((e) => e.data),
        500,
      )}`,
    );
  }
  const perms = D.t.events.filter((e) => e.type === "permission.requested");
  run.note(
    `permission.requested: ${short(
      perms.map((e) => e.data),
      500,
    )}`,
  );
  const sm = (
    D.t.events.find((e) => e.type === "system.message")!.data as {
      content: string;
    }
  ).content;
  run.note(
    `probe MCP tool mentioned in system prompt: ${sm.includes("probe_secret")}`,
  );
  await D.s.disconnect();
  const D2 = await open(client, "mcp-disabled", {
    permissions: { onRequest: approveReq("mcp2") },
    mcp: {
      servers: {
        probe: {
          type: "stdio",
          command: "node",
          args: [join(ws, "mcp-server.mjs")],
          tools: ["*"],
        },
      },
      disabledServers: ["probe"],
    },
  });
  const t2 = await turn(
    D2.s,
    "Call the probe_secret tool and reply with exactly what it returned. If you have no such tool say NOTOOL.",
  );
  run.check(
    "mcp.disabledServers: server not started, tool unavailable",
    !t2.includes(MCPV),
    t2.slice(0, 100),
  );
  await D2.s.disconnect();
  const D3 = await open(client, "mcp-excluded", {
    permissions: { onRequest: approveReq("mcp3") },
    tools: { excludedTools: ["mcp:probe_secret"] },
    mcp: {
      servers: {
        probe: {
          type: "stdio",
          command: "node",
          args: [join(ws, "mcp-server.mjs")],
          tools: ["*"],
        },
      },
    },
  });
  const t3 = await turn(
    D3.s,
    "Call the probe_secret tool and reply with exactly what it returned. If you have no such tool say NOTOOL.",
  );
  run.check(
    "excludedTools 'mcp:<tool>' hides an MCP tool",
    !t3.includes(MCPV),
    t3.slice(0, 100),
  );
  await D3.s.disconnect();
}

// E. empty vs coding-agent
{
  const emptyClient = new CopilotClient({
    mode: "empty",
    runtime: RuntimeConnection.forDefault({
      baseDirectory: join(ws, ".copilot-home"),
    }),
  } as never);
  await emptyClient.start();
  const E = await open(emptyClient, "empty", {
    tools: { availableTools: ["view"] },
  });
  const et = await toolList(E.s, "empty + availableTools:['view']");
  const esm = (
    E.t.events.find((e) => e.type === "system.message")!.data as {
      content: string;
    }
  ).content;
  const asm = (
    A.t.events.find((e) => e.type === "system.message")!.data as {
      content: string;
    }
  ).content;
  run.note(
    `system prompt length: coding-agent ${asm.length} vs empty ${esm.length}`,
  );
  run.log("empty-system", esm);
  run.log("default-system", asm);
  const sk = (x: { t: { events: SessionEvent[] } }) =>
    short(
      x.t.events
        .filter((e) => e.type === "session.skills_loaded")
        .map((e) =>
          ((e.data as { skills: { name: string }[] }).skills ?? []).map(
            (k) => k.name,
          ),
        ),
      200,
    );
  run.note(`skills: coding-agent ${sk(A)} vs empty ${sk(E)}`);
  run.note(
    `empty prompt has <tools> section: ${esm.includes("<tools>")}; tool-instruction headings default=${[...asm.matchAll(/^<(\w+)>/gm)].length} empty=${[...esm.matchAll(/^<(\w+)>/gm)].length}`,
  );
  run.check(
    "empty + availableTools ['view'] exposes ~only view",
    et.length <= 3 && et.includes("view"),
    et,
  );
  await E.s.disconnect();
  await emptyClient.stop();
}
await client.stop();
run.finish();
process.exit(0);
