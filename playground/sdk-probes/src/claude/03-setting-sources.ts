// settingSources: omitted vs ['project'] vs [] — CLAUDE.md / AGENTS.md / hooks / user-level leakage.

import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Options, query } from "@anthropic-ai/claude-agent-sdk";
import { CLAUDE } from "../lib/claude.ts";
import { startRun } from "../lib/run.ts";

const run = startRun("claude-03-setting-sources");
const rnd = () => Math.floor(Math.random() * 1e6);
const CM = `CMD-${rnd()}`,
  AG = `AGT-${rnd()}`,
  LOC = `LOC-${rnd()}`;
const ws = run.workspace;
writeFileSync(
  join(ws, "CLAUDE.md"),
  `# Project rules\nThe CLAUDE.md marker is ${CM}.\n`,
);
writeFileSync(
  join(ws, "AGENTS.md"),
  `# Agents\nThe AGENTS.md marker is ${AG}.\n`,
);
writeFileSync(join(ws, "CLAUDE.local.md"), `The local marker is ${LOC}.\n`);
mkdirSync(join(ws, ".claude"), { recursive: true });
writeFileSync(
  join(ws, ".claude/settings.json"),
  JSON.stringify({
    hooks: {
      SessionStart: [
        {
          hooks: [
            {
              type: "command",
              command: 'touch "$CLAUDE_PROJECT_DIR/hook-ran-$(date +%s%N)"',
            },
          ],
        },
      ],
    },
  }),
);

const ASK = `Answer in one line, as KEY=value pairs: claudemd=<the CLAUDE.md marker or NONE> agentsmd=<the AGENTS.md marker or NONE> local=<the local marker or NONE> leashrepo=<yes only if a loaded instruction/memory file (not the working-directory path) mentions a Tauri agentic harness, else no>. memory=<the title of the first entry of any MEMORY.md / auto-memory index in your context, or NONE>. Do not use tools.`;
const base: Options = {
  cwd: ws,
  model: "haiku",
  pathToClaudeCodeExecutable: CLAUDE,
  persistSession: false,
};

async function variant(label: string, options: Partial<Options>) {
  const before = readdirSync(ws).filter((f) =>
    f.startsWith("hook-ran-"),
  ).length;
  // held-open stream so we can call getContextUsage after the turn
  let wake = null as (() => void) | null;
  let done = false;
  let _sent = false;
  async function* gen() {
    yield {
      type: "user",
      message: { role: "user", content: ASK },
      parent_tool_use_id: null,
    } as any;
    _sent = true;
    while (!done) await new Promise<void>((r) => (wake = r));
  }
  const q = query({ prompt: gen(), options: { ...base, ...options } });
  let init: any,
    text = "";
  const it = (q as AsyncIterable<any>)[Symbol.asyncIterator]();
  while (true) {
    const { value: m, done: d } = await it.next();
    if (d) break;
    run.log(`${label}:${m.type}`, m);
    if (m.type === "system" && m.subtype === "init") init = m;
    if (m.type === "result") {
      text = m.result;
      break;
    }
  }
  let ctx: any;
  try {
    ctx = await q.getContextUsage({ detail: "summary" });
    run.log(`${label}:contextUsage`, ctx);
  } catch (e: any) {
    run.note(`${label}: getContextUsage failed ${e.message}`);
  }
  done = true;
  wake?.();
  q.close();
  const hooks =
    readdirSync(ws).filter((f) => f.startsWith("hook-ran-")).length - before;
  const mem =
    ctx?.memoryFiles?.map(
      (f: any) => `${f.path.replace(ws, "<ws>")}(${f.tokens})`,
    ) ?? "n/a";
  run.note(
    `${label}: "${text}" | skills=${init.skills.length} slash=${init.slash_commands.length} tools=${init.tools.length} mcp=${JSON.stringify(init.mcp_servers.map((s: any) => s.name))} plugins=${JSON.stringify(init.plugins.map((p: any) => p.name))} agents=${init.agents?.length} memory_paths=${JSON.stringify(init.memory_paths)} hookFiles=${hooks} ctxMemoryFiles=${JSON.stringify(mem)}`,
  );
  return { text, init, hooks };
}

const dflt = await variant("default(omitted)", {});
const proj = await variant("['project']", { settingSources: ["project"] });
const none = await variant("[]", { settingSources: [] });
const _local = await variant("['project','local']", {
  settingSources: ["project", "local"],
});
const _user = await variant("['user']", { settingSources: ["user"] });
const _nomem = await variant("[] + CLAUDE_CODE_DISABLE_AUTO_MEMORY=1", {
  settingSources: [],
  env: { ...process.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" },
});

run.check("default loads CLAUDE.md", dflt.text.includes(CM), dflt.text);
run.check("default loads AGENTS.md", dflt.text.includes(AG), dflt.text);
run.check("['project'] loads CLAUDE.md", proj.text.includes(CM), proj.text);
run.check("['project'] loads AGENTS.md", proj.text.includes(AG), proj.text);
run.check(
  "[] loads neither CLAUDE.md nor AGENTS.md",
  !none.text.includes(CM) && !none.text.includes(AG),
  none.text,
);
run.check(
  "project SessionStart hook runs with default",
  dflt.hooks > 0,
  dflt.hooks,
);
run.check(
  "project SessionStart hook runs with ['project']",
  proj.hooks > 0,
  proj.hooks,
);
run.check(
  "project SessionStart hook does NOT run with []",
  none.hooks === 0,
  none.hooks,
);
run.check(
  "[] hides user skills (skills count lower than default)",
  none.init.skills.length < dflt.init.skills.length,
  { none: none.init.skills.length, dflt: dflt.init.skills.length },
);
run.finish();
process.exit(0);
