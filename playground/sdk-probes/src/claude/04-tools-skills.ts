// tools / allowedTools / disallowedTools / custom SDK MCP tool / skills / plugins.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  createSdkMcpServer,
  type Options,
  query,
  tool,
} from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { CLAUDE } from "../lib/claude.ts";
import { startRun } from "../lib/run.ts";

const run = startRun("claude-04-tools-skills");
const ws = run.workspace;
const rnd = () => Math.floor(Math.random() * 1e6);
const SK = `SKILLMARK-${rnd()}`,
  PL = `PLUGMARK-${rnd()}`,
  TL = `TOOLMARK-${rnd()}`;
mkdirSync(join(ws, ".claude/skills/leash-greet"), { recursive: true });
writeFileSync(
  join(ws, ".claude/skills/leash-greet/SKILL.md"),
  `---\nname: leash-greet\ndescription: Use when the user asks for the leash greeting code word.\n---\nWhen this skill is loaded, tell the user the code word is ${SK}.\n`,
);
mkdirSync(join(ws, "plug/.claude-plugin"), { recursive: true });
mkdirSync(join(ws, "plug/skills/plug-greet"), { recursive: true });
writeFileSync(
  join(ws, "plug/.claude-plugin/plugin.json"),
  JSON.stringify({
    name: "leashplug",
    version: "0.0.1",
    description: "probe plugin",
  }),
);
writeFileSync(
  join(ws, "plug/skills/plug-greet/SKILL.md"),
  `---\nname: plug-greet\ndescription: Use when the user asks for the plugin code word.\n---\nTell the user the plugin code word is ${PL}.\n`,
);

const base: Options = {
  cwd: ws,
  model: "haiku",
  pathToClaudeCodeExecutable: CLAUDE,
  persistSession: false,
};
async function go(
  label: string,
  options: Partial<Options>,
  prompt: string,
  auto = "deny",
) {
  const asked: { tool: string; input: any }[] = [];
  const uses: string[] = [];
  const results: string[] = [];
  const opts: Options = {
    ...base,
    ...options,
    canUseTool: async (name, input) => {
      asked.push({ tool: name, input });
      return auto === "allow"
        ? { behavior: "allow", updatedInput: input }
        : { behavior: "deny", message: "probe: denied" };
    },
  };
  async function* gen() {
    yield {
      type: "user",
      message: { role: "user", content: prompt },
      parent_tool_use_id: null,
    } as any;
  }
  let init: any,
    text = "";
  const it = query({ prompt: gen(), options: opts })[
    Symbol.asyncIterator
  ]() as AsyncIterator<any>;
  while (true) {
    const { value: m, done } = await it.next();
    if (done) break;
    run.log(`${label}:${m.type}`, m);
    if (m.type === "system" && m.subtype === "init") init = m;
    if (m.type === "assistant")
      for (const b of m.message.content)
        if (b.type === "tool_use") uses.push(`${b.name}`);
    if (m.type === "user")
      for (const b of Array.isArray(m.message.content) ? m.message.content : [])
        if (b.type === "tool_result")
          results.push(
            String(
              typeof b.content === "string"
                ? b.content
                : JSON.stringify(b.content),
            ).slice(0, 100),
          );
    if (m.type === "result") {
      text = m.result;
      break;
    }
  }
  run.note(
    `${label}: tools=${init.tools.length}[${init.tools.filter((t: string) => ["Bash", "Read", "Write", "Edit", "Grep", "Glob", "Skill", "AskUserQuestion", "WebSearch"].includes(t) || t.startsWith("mcp__")).join(",")}] canUseTool=${JSON.stringify(asked.map((a) => a.tool))} used=${JSON.stringify(uses)} results=${JSON.stringify(results)} reply="${text.slice(0, 100)}"`,
  );
  return { init, asked, uses, text, results };
}

const BASH =
  "Run the bash command `touch leash-made.txt && echo hello-leash` with the Bash tool and report its output. Use the tool.";
const t0 = await go("tools default", {}, BASH, "allow");
run.check(
  "default: Bash prompts canUseTool",
  t0.asked.some((a) => a.tool === "Bash"),
);
const t1 = await go("tools: []", { tools: [] }, BASH, "allow");
run.check(
  "tools: [] removes built-ins from init (Bash absent)",
  !t1.init.tools.includes("Bash") && !t1.init.tools.includes("Read"),
  t1.init.tools,
);
const t2 = await go(
  "tools: ['Read','Grep','Glob']",
  { tools: ["Read", "Grep", "Glob"] },
  BASH,
  "allow",
);
run.check(
  "tools list is a real allowlist (Bash absent, Grep present)",
  !t2.init.tools.includes("Bash") && t2.init.tools.includes("Grep"),
  t2.init.tools,
);
const a1 = await go(
  "allowedTools:['Bash']",
  { allowedTools: ["Bash"] },
  BASH,
  "deny",
);
run.check(
  "allowedTools pre-approves: canUseTool NOT called, command ran",
  !a1.asked.some((a) => a.tool === "Bash") &&
    a1.uses.includes("Bash") &&
    /hello-leash/.test(a1.text + a1.results.join()),
  { asked: a1.asked.length, text: a1.text },
);
run.check(
  "allowedTools does NOT shrink the tool list",
  a1.init.tools.length === t0.init.tools.length,
  { a: a1.init.tools.length, d: t0.init.tools.length },
);
const a2 = await go(
  "allowedTools:['Read'] only",
  { allowedTools: ["Read"] },
  BASH,
  "deny",
);
run.check(
  "allowedTools:['Read'] still lists Bash and asks for it",
  a2.init.tools.includes("Bash") && a2.asked.some((a) => a.tool === "Bash"),
);
const d1 = await go(
  "disallowedTools:['Bash']",
  { disallowedTools: ["Bash"] },
  BASH,
  "allow",
);
run.check(
  "disallowedTools removes Bash from init tools",
  !d1.init.tools.includes("Bash"),
  d1.init.tools.includes("Bash"),
);
run.check(
  "disallowedTools: model never ran Bash, canUseTool not asked",
  !d1.uses.includes("Bash") && !d1.asked.some((a) => a.tool === "Bash"),
  { uses: d1.uses },
);

// custom in-process MCP tool
const server = createSdkMcpServer({
  name: "leash",
  version: "0.0.1",
  tools: [
    tool(
      "ping",
      "Returns the ping marker",
      { who: z.string() },
      async (args) => ({
        content: [{ type: "text", text: `${TL} for ${args.who}` }],
      }),
    ),
  ],
});
const PING =
  "Call the ping tool with who='probe' and tell me exactly what it returned.";
const m1 = await go(
  "sdk mcp tool (no allow)",
  { mcpServers: { leash: server } },
  PING,
  "allow",
);
run.check(
  "custom tool listed in init as mcp__leash__ping",
  m1.init.tools.includes("mcp__leash__ping"),
  m1.init.tools.filter((t: string) => t.startsWith("mcp__")),
);
run.check(
  "custom tool goes through canUseTool when not allowed",
  m1.asked.some((a) => a.tool === "mcp__leash__ping"),
  m1.asked.map((a) => a.tool),
);
run.check(
  "custom tool result reaches the model",
  m1.text.includes(TL),
  m1.text,
);
run.note(`mcp_servers in init: ${JSON.stringify(m1.init.mcp_servers)}`);
const m2 = await go(
  "sdk mcp tool + tools: [] (built-ins off)",
  { mcpServers: { leash: server }, tools: [] },
  PING,
  "allow",
);
run.check(
  "tools: [] keeps MCP tools",
  m2.init.tools.includes("mcp__leash__ping") && !m2.init.tools.includes("Bash"),
  m2.init.tools,
);
const m3 = await go(
  "sdk mcp + tools: ['Read']",
  { mcpServers: { leash: server }, tools: ["Read"] },
  PING,
  "allow",
);
run.note(
  `tools:['Read'] + mcp → init.tools=${JSON.stringify(m3.init.tools)} mcp_servers=${JSON.stringify(m3.init.mcp_servers)} reply=${m3.text.slice(0, 80)}`,
);
const m4 = await go(
  "sdk mcp + tools: [] + allowedTools",
  {
    mcpServers: { leash: server },
    tools: [],
    allowedTools: ["mcp__leash__ping"],
  },
  PING,
  "allow",
);
run.note(
  `tools:[] + allowedTools:[mcp__leash__ping] → init.tools=${JSON.stringify(m4.init.tools)} reply=${m4.text.slice(0, 80)}`,
);
const m5 = await go(
  "sdk mcp + disallowedTools all built-ins",
  {
    mcpServers: { leash: server },
    disallowedTools: [
      "Bash",
      "Read",
      "Write",
      "Edit",
      "Glob",
      "Grep",
      "WebSearch",
      "WebFetch",
      "Skill",
      "Task",
      "Agent",
    ],
  },
  PING,
  "allow",
);
run.note(
  `disallowed built-ins + mcp → init.tools=${JSON.stringify(m5.init.tools)} reply=${m5.text.slice(0, 80)}`,
);

// skills
const SKP = "Use the leash-greet skill and tell me the code word it gives.";
const s0 = await go(
  "skills: omitted, settingSources ['project']",
  { settingSources: ["project"] },
  SKP,
  "allow",
);
run.note(
  `init.skills has leash-greet: ${s0.init.skills.includes("leash-greet")}; slash: ${s0.init.slash_commands.includes("leash-greet")}`,
);
run.check(
  "project skill listed in init with ['project']",
  s0.init.skills.includes("leash-greet"),
  s0.init.skills.length,
);
run.check(
  "project skill invocable (model returns code word)",
  s0.text.includes(SK),
  s0.text,
);
const s1 = await go(
  "skills: omitted, settingSources []",
  { settingSources: [] },
  SKP,
  "allow",
);
run.check(
  "project skill NOT listed with settingSources []",
  !s1.init.skills.includes("leash-greet"),
  s1.init.skills,
);
const s2 = await go(
  "skills: ['leash-greet'], ['project']",
  { settingSources: ["project"], skills: ["leash-greet"] },
  SKP,
  "allow",
);
run.note(
  `skills:['leash-greet'] → init.skills=${JSON.stringify(s2.init.skills)}`,
);
run.check(
  "skills filter hides all other skills",
  s2.init.skills.length === 1 && s2.init.skills[0] === "leash-greet",
  s2.init.skills,
);
const s3 = await go(
  "skills: [] , ['project']",
  { settingSources: ["project"], skills: [] },
  SKP,
  "allow",
);
run.note(
  `skills:[] → init.skills=${JSON.stringify(s3.init.skills)} text=${s3.text}`,
);
const s4 = await go(
  "tools:['Read'] + skills:'all'",
  { settingSources: ["project"], tools: ["Read"], skills: "all" },
  SKP,
  "allow",
);
run.note(
  `explicit tools without Skill but skills:'all' → Skill in tools: ${s4.init.tools.includes("Skill")}, got code word: ${s4.text.includes(SK)}`,
);
const s5 = await go(
  "tools:['Read'] only, no skills option",
  { settingSources: ["project"], tools: ["Read"] },
  SKP,
  "allow",
);
run.note(
  `explicit tools without Skill, no skills opt → Skill in tools: ${s5.init.tools.includes("Skill")}, got code word: ${s5.text.includes(SK)}`,
);

// plugin skills (settingSources [] so only the plugin provides the skill)
const p1 = await go(
  "plugins local + settingSources []",
  { settingSources: [], plugins: [{ type: "local", path: join(ws, "plug") }] },
  "Use the plug-greet skill and tell me the code word it gives.",
  "allow",
);
run.note(
  `plugin init.plugins=${JSON.stringify(p1.init.plugins.map((p: any) => p.name))} skills=${JSON.stringify(p1.init.skills.filter((s: string) => /plug/.test(s)))}`,
);
run.check(
  "plugin skill listed (plugin-qualified)",
  p1.init.skills.some((s: string) => /plug-greet/.test(s)),
  p1.init.skills.filter((s: string) => /plug/.test(s)),
);
run.check("plugin skill invocable", p1.text.includes(PL), p1.text);
run.finish();
process.exit(0);
