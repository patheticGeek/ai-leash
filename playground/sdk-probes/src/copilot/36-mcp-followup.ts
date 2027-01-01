// Follow-up: MCP tool qualified names/exclusion, and removing the ambient built-in github-mcp-server.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { short, startRun } from "../lib/run.ts";
import { approveAll, CopilotClient, MODEL, track, turn } from "./30-util.ts";

const run = startRun("copilot-36-mcp-followup");
const ws = run.workspace;
const MCPV = `MCPVAL-${Math.floor(Math.random() * 1e6)}`;
const prev = join(import.meta.dirname, "35-tools-mcp.ts");
const src = readFileSync(prev, "utf8");
const m = src.match(
  /writeFileSync\(join\(ws, "mcp-server.mjs"\), `([\s\S]*?)`\);/,
);
writeFileSync(
  join(ws, "mcp-server.mjs"),
  (m?.[1] ?? "").replace("${MCPV}", MCPV).replace(/\\\\n/g, "\\n"),
);
const servers = {
  probe: {
    type: "stdio",
    command: "node",
    args: [join(ws, "mcp-server.mjs")],
    tools: ["*"],
  },
};
const client = new CopilotClient({ mode: "coding-agent" });
await client.start();
const names = (t: string) =>
  t
    .replace(/[`\n]/g, "")
    .split(/[,\s]+/)
    .filter(Boolean)
    .sort();
async function go(tag: string, opts: Record<string, unknown>) {
  const s = await client.createSession({
    model: MODEL,
    workingDirectory: ws,
    permissions: { onRequest: approveAll },
    mcp: { servers },
    ...opts,
  } as never);
  const t = track(run, s, tag);
  const text = await turn(
    s,
    "List the exact names of every tool you can call, comma-separated, nothing else. Do not call any tool.",
  );
  const n = names(text);
  const loaded = t.events
    .filter((e) => e.type === "session.mcp_servers_loaded")
    .map((e) =>
      ((e.data as any).servers ?? []).map((x: any) => `${x.name}:${x.status}`),
    );
  run.note(
    `${tag}: ${n.length} tools; probe tool visible=${n.some((x) => /probe_secret/.test(x))}; github-mcp visible=${n.some((x) => x.includes("github-mcp-server"))}; mcp servers loaded=${short(loaded, 200)}; names with probe/github: ${n.filter((x) => /probe|github/.test(x)).join(",")}`,
  );
  await s.disconnect();
  return n;
}
await go("baseline", {});
await go("excluded mcp:probe-probe_secret", {
  tools: { excludedTools: ["mcp:probe-probe_secret"] },
});
await go("excluded bare probe-probe_secret", {
  tools: { excludedTools: ["probe-probe_secret"] },
});
await go("excluded mcp:probe-*", { tools: { excludedTools: ["mcp:probe-*"] } });
await go("excluded mcp:github-mcp-server-*", {
  tools: { excludedTools: ["mcp:github-mcp-server-*"] },
});
await go("disabledServers github-mcp-server", {
  mcp: { servers, disabledServers: ["github-mcp-server"] },
});
await go("excluded list_bash/read_bash/stop_bash + bash", {
  tools: { excludedTools: ["bash", "read_bash", "stop_bash", "list_bash"] },
});
await client.stop();
run.finish();
process.exit(0);
