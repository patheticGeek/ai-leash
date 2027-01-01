// What changes without pathToClaudeCodeExecutable (bundled binary): version, account connectors, isolation.
import { type Options, query } from "@anthropic-ai/claude-agent-sdk";
import { CLAUDE } from "../lib/claude.ts";
import { startRun } from "../lib/run.ts";

const run = startRun("claude-31-bundled");
async function init(label: string, options: Partial<Options>) {
  const q = query({
    prompt: "Reply with only: ok",
    options: {
      cwd: run.workspace,
      model: "haiku",
      persistSession: false,
      ...options,
    },
  });
  let i: any;
  for await (const m of q as AsyncIterable<any>) {
    run.log(`${label}:${m.type}`, m);
    if (m.type === "system" && m.subtype === "init") i = m;
  }
  run.note(
    `${label}: version=${i.claude_code_version} apiKeySource=${i.apiKeySource} mcp=${JSON.stringify(i.mcp_servers)} skills=${i.skills.length} tools=${i.tools.length} plugins=${i.plugins.map((p: any) => p.name)}`,
  );
  return i;
}
const user = CLAUDE;
await init("user CLI, default", { pathToClaudeCodeExecutable: user });
await init("bundled, default", {});
const b2 = await init("bundled, settingSources []", { settingSources: [] });
await init("bundled, [] + ENABLE_CLAUDEAI_MCP_SERVERS=false", {
  settingSources: [],
  env: { ...process.env, ENABLE_CLAUDEAI_MCP_SERVERS: "false" },
});
run.note(
  `bundled isolates account connectors with []: ${b2.mcp_servers.length === 0}`,
);
run.finish();
process.exit(0);
