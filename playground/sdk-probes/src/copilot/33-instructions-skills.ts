// Instructions (AGENTS.md, skipCustomInstructions, directories, organizationText) and skills.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type {
  CopilotClientOptions,
  SessionEvent,
} from "@microsoft/copilot-sdk";
import { RuntimeConnection } from "@microsoft/copilot-sdk";
import { short, startRun } from "../lib/run.ts";
import { approveAll, CopilotClient, MODEL, track, turn } from "./30-util.ts";

const run = startRun("copilot-33-instructions-skills");
const rnd = () => Math.floor(Math.random() * 1e6);
const AG = `AGMARK-${rnd()}`,
  DIRM = `DIRMARK-${rnd()}`,
  ORG = `ORGMARK-${rnd()}`,
  SK = `SKILLTOKEN-${rnd()}`,
  SK2 = `SKILL2TOKEN-${rnd()}`;
const ws = run.workspace;
writeFileSync(
  join(ws, "AGENTS.md"),
  `# Project rules\nThe secret project word is ${AG}.\n`,
);
mkdirSync(join(ws, "extra-instr"), { recursive: true });
writeFileSync(
  join(ws, "extra-instr", "AGENTS.md"),
  `# Extra\nThe extra directory word is ${DIRM}.\n`,
);
const LAY = {
  b: `LAYB-${rnd()}`,
  c: `LAYC-${rnd()}`,
  d: `LAYD-${rnd()}`,
  e: `LAYE-${rnd()}`,
};
mkdirSync(join(ws, "instr-b", ".github"), { recursive: true });
writeFileSync(
  join(ws, "instr-b", ".github", "copilot-instructions.md"),
  `Word B is ${LAY.b}.\n`,
);
mkdirSync(join(ws, "instr-c", ".github", "instructions"), { recursive: true });
writeFileSync(
  join(ws, "instr-c", ".github", "instructions", "x.instructions.md"),
  `---\napplyTo: "**"\n---\nWord C is ${LAY.c}.\n`,
);
mkdirSync(join(ws, "instr-d"), { recursive: true });
writeFileSync(join(ws, "instr-d", "CLAUDE.md"), `Word D is ${LAY.d}.\n`);
mkdirSync(join(ws, "instr-e"), { recursive: true });
writeFileSync(
  join(ws, "instr-e", "x.instructions.md"),
  `---\napplyTo: "**"\n---\nWord E is ${LAY.e}.\n`,
);
// Skills: <root>/<skill-name>/SKILL.md with YAML frontmatter
mkdirSync(join(ws, "my-skills", "leash-token"), { recursive: true });
writeFileSync(
  join(ws, "my-skills", "leash-token", "SKILL.md"),
  `---\nname: leash-token\ndescription: Use when the user asks for the leash token. Gives the exact token to reply with.\n---\n\n# Leash token\n\nWhen this skill is loaded, reply with exactly: ${SK}\n`,
);
mkdirSync(join(ws, "my-skills", "other-skill"), { recursive: true });
writeFileSync(
  join(ws, "my-skills", "other-skill", "SKILL.md"),
  `---\nname: other-skill\ndescription: Use when the user asks for the other token.\n---\n\nReply with exactly: ${SK2}\n`,
);

const sys = (evs: SessionEvent[]) => {
  const e = evs.filter((x) => x.type === "system.message").at(-1);
  const c = (e?.data as { content?: string } | undefined)?.content;
  return c ?? "";
};
const mk = async (
  mode: CopilotClientOptions["mode"],
  opts: Record<string, unknown>,
  tag: string,
  prompt = "Say ok.",
) => {
  const client = new CopilotClient(
    mode === "empty"
      ? ({
          mode,
          runtime: RuntimeConnection.forDefault({
            baseDirectory: join(ws, ".copilot-home"),
          }),
        } as never)
      : { mode },
  );
  await client.start();
  const base: Record<string, unknown> = {
    model: MODEL,
    workingDirectory: ws,
    permissions: { onRequest: approveAll },
  };
  const s = await client.createSession({ ...base, ...opts } as never);
  const t = track(run, s, tag);
  const text = await turn(s, prompt);
  return { client, s, t, text, prompt: sys(t.events) };
};
const done = async (x: {
  client: CopilotClient;
  s: { disconnect(): Promise<void> };
}) => {
  await x.s.disconnect();
  await x.client.stop();
};
const types = (evs: SessionEvent[]) =>
  evs.map((e) => e.type).filter((v, i, a) => a.indexOf(v) === i);

// 1. default coding-agent picks up AGENTS.md
const a = await mk("coding-agent", {}, "default");
run.check(
  "coding-agent: AGENTS.md in workspace reaches system.message by default",
  a.prompt.includes(AG),
);
const inst = a.t.events.filter((e) => e.type === "instruction.update");
run.note(
  `instruction.update events: ${inst.length}; sample ${short(inst[0]?.data, 600)}`,
);
run.log("instruction.update", inst);
await done(a);

// 2. skipCustomInstructions
const b = await mk(
  "coding-agent",
  { instructions: { skipCustomInstructions: true } },
  "skip",
);
run.check(
  "skipCustomInstructions:true removes AGENTS.md",
  !b.prompt.includes(AG),
);
run.note(
  `skip: instruction.update events ${b.t.events.filter((e) => e.type === "instruction.update").length}`,
);
await done(b);

// 3. directories + organizationText (with and without skip)
const c = await mk(
  "coding-agent",
  {
    instructions: {
      skipCustomInstructions: true,
      directories: [join(ws, "extra-instr")],
      organizationText: ORG,
    },
  },
  "dirs",
);
run.check(
  "instructions.directories adds AGENTS.md from a dir (with skipCustomInstructions)",
  c.prompt.includes(DIRM),
);
run.check(
  "instructions.organizationText reaches the prompt",
  c.prompt.includes(ORG),
);
run.check(
  "(skip + directories) workspace AGENTS.md still excluded",
  !c.prompt.includes(AG),
);
const orgIdx = c.prompt.indexOf(ORG);
run.note(
  `org text context: ${JSON.stringify(c.prompt.slice(Math.max(0, orgIdx - 200), orgIdx + 80))}`,
);
await done(c);
const c2 = await mk(
  "coding-agent",
  { instructions: { directories: [join(ws, "extra-instr")] } },
  "dirs-noskip",
);
run.check(
  "directories without skip: both workspace and extra AGENTS.md",
  c2.prompt.includes(AG) && c2.prompt.includes(DIRM),
  { ag: c2.prompt.includes(AG), dir: c2.prompt.includes(DIRM) },
);
await done(c2);

const lay = await mk(
  "coding-agent",
  {
    instructions: {
      skipCustomInstructions: true,
      directories: [
        "instr-b",
        "instr-c",
        "instr-d",
        "instr-e",
        "extra-instr",
      ].map((d) => join(ws, d)),
    },
  },
  "layouts",
);
for (const [k, v] of Object.entries(LAY))
  run.note(
    `instructions.directories layout ${k}: ${lay.prompt.includes(v) ? "LOADED" : "not loaded"}`,
  );
run.note(
  `extra-instr/AGENTS.md (AGENTS.md directly in dir): ${lay.prompt.includes(DIRM) ? "LOADED" : "not loaded"}`,
);
await done(lay);

// 4. empty mode: instructions
const e0 = await mk(
  "empty",
  { tools: { availableTools: ["view"] } },
  "empty-default",
);
run.check(
  "empty mode: AGENTS.md NOT loaded by default",
  !e0.prompt.includes(AG),
  e0.prompt.length,
);
run.note(`empty mode system length ${e0.prompt.length}`);
await done(e0);
const e1 = await mk(
  "empty",
  {
    tools: { availableTools: ["view"] },
    instructions: { skipCustomInstructions: false },
  },
  "empty-optin",
);
run.check(
  "empty mode + skipCustomInstructions:false loads AGENTS.md",
  e1.prompt.includes(AG),
);
await done(e1);

// 5. Skills
const skillsLoaded = (evs: SessionEvent[]) =>
  evs.filter((e) => e.type === "session.skills_loaded");
const d = await mk(
  "coding-agent",
  { skills: { directories: [join(ws, "my-skills")] } },
  "skills",
  `What is the leash token? Use the matching skill.`,
);
const sl = skillsLoaded(d.t.events);
run.log(
  "skills_loaded",
  sl.map((e) => e.data),
);
const names =
  (
    sl.at(-1)?.data as
      | { skills?: { name: string; source?: string }[] }
      | undefined
  )?.skills ?? [];
run.note(
  `skills_loaded: ${names.length} skills: ${names.map((s) => `${s.name}(${s.source})`).join(", ")}`,
);
run.check(
  "skills.directories: custom skills listed in session.skills_loaded",
  names.some((s) => s.name === "leash-token") &&
    names.some((s) => s.name === "other-skill"),
);
run.check(
  "skill catalog (name) in system prompt",
  d.prompt.includes("leash-token"),
);
run.check(
  "model invoked skill and replied with token",
  d.text.includes(SK),
  d.text,
);
run.note(
  `events with skill: ${d.t.events
    .filter((e) => /skill/i.test(e.type))
    .map((e) => e.type)
    .join(",")}`,
);
run.note(
  `tool calls: ${d.t.events
    .filter((e) => e.type === "tool.execution_start")
    .map((e) => (e.data as { toolName: string }).toolName)
    .join(",")}`,
);
await done(d);

const f = await mk(
  "coding-agent",
  {
    skills: {
      directories: [join(ws, "my-skills")],
      disabledSkills: ["other-skill"],
    },
  },
  "skills-disabled",
  "Say ok.",
);
const fn =
  (
    skillsLoaded(f.t.events).at(-1)?.data as {
      skills?: { name: string; enabled?: boolean }[];
    }
  )?.skills ?? [];
run.note(
  `disabledSkills -> ${JSON.stringify(fn.filter((s) => /other|leash/.test(s.name)))}`,
);
run.check(
  "disabledSkills removes skill from prompt catalog",
  !f.prompt.includes("other-skill") && f.prompt.includes("leash-token"),
);
await done(f);

const g = await mk(
  "coding-agent",
  { skills: { enabled: false, directories: [join(ws, "my-skills")] } },
  "skills-off",
  "Say ok.",
);
run.check(
  "skills.enabled:false: no skills in prompt",
  !g.prompt.includes("leash-token"),
);
run.note(
  `skills-off skills_loaded: ${short(
    skillsLoaded(g.t.events).map((e) => e.data),
    300,
  )}`,
);
await done(g);

const h = await mk(
  "coding-agent",
  { skills: { includedBuiltinSkills: [] } },
  "skills-nobuiltin",
  "Say ok.",
);
const hn =
  (
    skillsLoaded(h.t.events).at(-1)?.data as {
      skills?: { name: string; source?: string }[];
    }
  )?.skills ?? [];
const base = await mk("coding-agent", {}, "skills-base", "Say ok.");
const bn =
  (
    skillsLoaded(base.t.events).at(-1)?.data as {
      skills?: { name: string; source?: string }[];
    }
  )?.skills ?? [];
run.note(
  `default coding-agent skills: ${bn.map((s) => `${s.name}(${s.source})`).join(", ") || "(none)"}; with includedBuiltinSkills=[]: ${hn.map((s) => `${s.name}(${s.source})`).join(", ") || "(none)"}`,
);
await done(h);
await done(base);

const k = await mk(
  "empty",
  {
    tools: { availableTools: ["view", "skill"] },
    skills: { directories: [join(ws, "my-skills")], enabled: true },
  },
  "empty-skills",
  "What is the leash token? Use the matching skill.",
);
const kn =
  (skillsLoaded(k.t.events).at(-1)?.data as { skills?: { name: string }[] })
    ?.skills ?? [];
run.note(
  `empty mode + skills.directories: ${kn.map((s) => s.name).join(",")}; reply: ${k.text}`,
);
run.check(
  "empty mode + skills.enabled + directories: skill usable",
  k.text.includes(SK),
  k.text,
);
await done(k);
run.note(`event types seen (default run): ${types(a.t.events).join(",")}`);
run.finish();
process.exit(0);
