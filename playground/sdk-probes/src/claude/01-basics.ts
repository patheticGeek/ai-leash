// Claude basics: every SDKMessage type of a simple turn, init contents, result, answering model.
import { query, type SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { CLAUDE } from "../lib/claude.ts";
import { short, startRun } from "../lib/run.ts";

const run = startRun("claude-01-basics");
const bundled = process.env.BUNDLED === "1";

const t0 = Date.now();
const types = new Map<string, number>();
const msgs: SDKMessage[] = [];
let firstMsgMs = 0;
const q = query({
  prompt: "Reply with exactly the word: pong",
  options: {
    cwd: run.workspace,
    model: "haiku",
    ...(bundled ? {} : { pathToClaudeCodeExecutable: CLAUDE }),
    permissionMode: "default",
  },
});
for await (const m of q) {
  if (!firstMsgMs) firstMsgMs = Date.now() - t0;
  const key = m.type + ("subtype" in m && m.subtype ? `/${m.subtype}` : "");
  types.set(key, (types.get(key) ?? 0) + 1);
  msgs.push(m);
  run.log(`msg:${key}`, m);
}
run.note(
  `bundled=${bundled} first message after ${firstMsgMs}ms, total ${Date.now() - t0}ms`,
);
run.note(
  `message types: ${[...types.entries()].map(([k, v]) => `${k}×${v}`).join(", ")}`,
);

const init = msgs.find(
  (m) => m.type === "system" && (m as any).subtype === "init",
) as any;
if (init) {
  const {
    tools,
    model,
    permissionMode,
    slash_commands,
    skills,
    mcp_servers,
    apiKeySource,
    plugins,
    agents,
    claude_code_version,
    output_style,
    cwd,
    session_id,
  } = init;
  run.note(`init keys: ${Object.keys(init).join(", ")}`);
  run.note(
    `init: ${short({ model, permissionMode, apiKeySource, claude_code_version, output_style, cwd, session_id, mcp_servers, plugins, skills, agents }, 900)}`,
  );
  run.note(`init tools(${tools?.length}): ${tools?.join(",")}`);
  run.note(
    `init slash_commands(${slash_commands?.length}): ${slash_commands?.join(",")}`,
  );
}
run.check("init message present", !!init);
const assistants = msgs.filter((m) => m.type === "assistant") as any[];
run.note(
  `assistant models: ${[...new Set(assistants.map((a) => a.message.model))].join(", ")}`,
);
run.check(
  "assistant message.model is concrete id",
  assistants.some((a) => /claude-/.test(a.message.model)),
  assistants.map((a) => a.message.model),
);
const result = msgs.find((m) => m.type === "result") as any;
run.note(
  `result: ${short({ subtype: result?.subtype, total_cost_usd: result?.total_cost_usd, usage: result?.usage, modelUsage: result?.modelUsage, num_turns: result?.num_turns, duration_ms: result?.duration_ms, duration_api_ms: result?.duration_api_ms, result: result?.result, stop_reason: result?.stop_reason }, 1800)}`,
);
run.check(
  "result has cost/usage/modelUsage/num_turns/duration",
  result &&
    "total_cost_usd" in result &&
    "usage" in result &&
    "modelUsage" in result &&
    "num_turns" in result &&
    "duration_ms" in result,
);
run.finish();
process.exit(0);
