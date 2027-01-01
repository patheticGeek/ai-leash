// System prompt: preset+append reaches the model; persistence on resume (snapshot semantics);
// plain string replaces; snapshot:false allows a new append on resume.
import { type Options, query } from "@anthropic-ai/claude-agent-sdk";
import { CLAUDE } from "../lib/claude.ts";
import { startRun } from "../lib/run.ts";

const run = startRun("claude-02-system-prompt");
const base: Options = {
  cwd: run.workspace,
  model: "haiku",
  pathToClaudeCodeExecutable: CLAUDE,
  settingSources: [],
  persistSession: true,
};
const rnd = () => Math.floor(Math.random() * 1e6);
const ASK =
  "Look at your system instructions for a marker of the form LEASH-<digits>. Reply with only that marker, or NONE if there is none.";

async function ask(label: string, options: Options, prompt = ASK) {
  let text = "",
    sid = "",
    usage: any,
    init: any;
  for await (const m of query({
    prompt,
    options: { ...base, ...options },
  }) as AsyncIterable<any>) {
    run.log(`${label}:${m.type}`, m);
    if (m.type === "system" && m.subtype === "init") {
      init = m;
      sid = m.session_id;
    }
    if (m.type === "result") {
      text = m.result;
      usage = m.usage;
    }
  }
  const input =
    (usage?.input_tokens ?? 0) +
    (usage?.cache_creation_input_tokens ?? 0) +
    (usage?.cache_read_input_tokens ?? 0);
  run.note(
    `${label}: "${text.slice(0, 120)}" session=${sid.slice(0, 8)} totalInputTokens=${input} tools=${init?.tools?.length}`,
  );
  return { text, sid, input };
}

const M1 = `LEASH-${rnd()}`,
  M2 = `LEASH-${rnd()}`;
const OK = "Reply with only: OK";
const app = (m: string, snapshot?: boolean) => ({
  type: "preset" as const,
  preset: "claude_code" as const,
  append: `The marker is ${m}.`,
  ...(snapshot === undefined ? {} : { snapshot }),
});
// A/B: default snapshot. Turn 1 never reveals the marker so history can't leak it.
const a = await ask("A new session, append M1", { systemPrompt: app(M1) }, OK);
const a2 = await ask("A2 same session, ask marker (systemPrompt re-supplied)", {
  resume: a.sid,
  systemPrompt: app(M1),
});
run.check("preset+append reaches the model", a2.text.includes(M1), a2.text);
const b0 = await ask(
  "B0 new session, append M1",
  { systemPrompt: app(M1) },
  OK,
);
const b = await ask("B resume, NO systemPrompt, ask marker", {
  resume: b0.sid,
});
run.check(
  "default: append persists on resume WITHOUT re-supplying",
  b.text.includes(M1),
  b.text,
);
const c0 = await ask(
  "C0 new session, append M1",
  { systemPrompt: app(M1) },
  OK,
);
const c = await ask("C resume with different append M2 (default snapshot)", {
  resume: c0.sid,
  systemPrompt: app(M2),
});
run.check(
  "default snapshot: a different append on resume is ignored (M1 wins)",
  c.text.includes(M1) && !c.text.includes(M2),
  c.text,
);
const d = await ask(
  "D new session snapshot:false, append M1",
  { systemPrompt: app(M1, false) },
  OK,
);
const e = await ask("E resume of D, no systemPrompt", { resume: d.sid });
run.check(
  "snapshot:false: append does NOT persist w/o re-supplying",
  !e.text.includes(M1),
  e.text,
);
const d2 = await ask(
  "D2 new session snapshot:false, append M1",
  { systemPrompt: app(M1, false) },
  OK,
);
const f = await ask("F resume of D2, new append M2, snapshot:false", {
  resume: d2.sid,
  systemPrompt: app(M2, false),
});
run.check(
  "snapshot:false: new append on resume takes effect",
  f.text.includes(M2) && !f.text.includes(M1),
  f.text,
);

const s = await ask("H plain string", {
  systemPrompt: `You are a terse bot. The marker is ${M1}.`,
});
run.check("string systemPrompt reaches the model", s.text.includes(M1), s.text);
const _idq =
  "Are you Claude Code with a Bash tool and the ability to edit files? One short sentence.";
const s2 = await ask(
  "I string: identity",
  { systemPrompt: `You are a terse bot called Zed.` },
  "Who are you and what tools do you have? One short sentence.",
);
const p2 = await ask(
  "J preset: identity",
  { systemPrompt: { type: "preset", preset: "claude_code" } },
  "Who are you and what tools do you have? One short sentence.",
);
run.note(
  `token footprint: preset=${p2.input} string=${s2.input} (replacement check: string << preset)`,
);
run.check(
  "string replaces vendor prompt (smaller input than preset)",
  s2.input < p2.input,
  { string: s2.input, preset: p2.input },
);
const o = await ask(
  "K omitted systemPrompt",
  {},
  "Who are you and what tools do you have? One short sentence.",
);
run.note(`omitted footprint=${o.input} vs preset=${p2.input}`);

// Mid-session: held-open stream, turn 1, then try to change the prompt; then turn 2.
{
  let push!: (t: string) => void;
  let end!: () => void;
  const queue: string[] = [];
  let wake: (() => void) | null = null;
  let done = false;
  push = (t) => {
    queue.push(t);
    wake?.();
  };
  end = () => {
    done = true;
    wake?.();
  };
  async function* gen() {
    while (true) {
      while (queue.length)
        yield {
          type: "user",
          message: { role: "user", content: queue.shift()! },
          parent_tool_use_id: null,
        } as any;
      if (done) return;
      await new Promise<void>((r) => (wake = r));
    }
  }
  const q = query({
    prompt: gen(),
    options: { ...base, systemPrompt: app(M1, false) },
  });
  const it = q[Symbol.asyncIterator]();
  async function turn(t: string) {
    push(t);
    while (true) {
      const { value: m, done } = await it.next();
      if (done) return "";
      run.log(`L:${m.type}`, m);
      if (m.type === "result") return (m as any).result as string;
    }
  }
  run.note(`L turn1 (marker ask, M1 in prompt): ${await turn(ASK)}`);
  for (const [name, fn] of [
    [
      "applyFlagSettings({appendSystemPrompt})",
      () =>
        (q as any).applyFlagSettings({
          appendSystemPrompt: `The marker is ${M2}.`,
        }),
    ],
    [
      "applyFlagSettings({systemPrompt})",
      () =>
        (q as any).applyFlagSettings({ systemPrompt: `The marker is ${M2}.` }),
    ],
    ["setModel('sonnet') (snapshot:false)", () => q.setModel("sonnet")],
  ] as const) {
    try {
      await fn();
      run.note(`L ${name}: accepted`);
    } catch (err: any) {
      run.note(`L ${name}: rejected: ${err.message}`);
    }
  }
  const t2 = await turn(ASK);
  run.note(`L turn2 after attempted mid-session change: ${t2}`);
  run.check(
    "no mid-session API changes the append (turn 2 still M1)",
    t2.includes(M1) && !t2.includes(M2),
    t2,
  );
  end();
  q.close();
}
run.finish();
process.exit(0);
