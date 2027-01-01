// Model catalogue before any prompt (held-open stream), session-file side effects,
// setModel mid-session, effort/thinking, accountInfo, getContextUsage.

import { execSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type Options, query } from "@anthropic-ai/claude-agent-sdk";
import { CLAUDE } from "../lib/claude.ts";
import { short, startRun, withTimeout } from "../lib/run.ts";

const run = startRun("claude-05-models");
const ws = run.workspace;
const projDirOf = (cwd: string) =>
  join(homedir(), ".claude/projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"));
let curCwd = ws;
const touched = () => {
  const d = projDirOf(curCwd);
  return existsSync(d)
    ? execSync(`find ${d} -type f | head -20`, { encoding: "utf8" })
        .trim()
        .split("\n")
        .filter(Boolean)
    : [];
};

function heldOpen() {
  let wake: (() => void) | null = null;
  const queue: any[] = [];
  let done = false;
  async function* gen() {
    while (true) {
      while (queue.length) yield queue.shift();
      if (done) return;
      await new Promise<void>((r) => (wake = r));
    }
  }
  return {
    gen: gen(),
    send: (text: string) => {
      queue.push({
        type: "user",
        message: { role: "user", content: text },
        parent_tool_use_id: null,
      });
      wake?.();
    },
    end: () => {
      done = true;
      wake?.();
    },
  };
}

async function catalogue(label: string, options: Partial<Options>) {
  const cwd = join(ws, label.replace(/\W+/g, "-"));
  mkdirSync(cwd, { recursive: true });
  curCwd = cwd;
  const h = heldOpen();
  const t0 = Date.now();
  const q = query({
    prompt: h.gen,
    options: { cwd, model: "haiku", ...options },
  });
  const seen: any[] = [];
  const it = (q as AsyncIterable<any>)[Symbol.asyncIterator]();
  let pump = true;
  (async () => {
    try {
      while (pump) {
        const r = await it.next();
        if (r.done) break;
        seen.push(r.value);
        run.log(`${label}:msg:${r.value.type}`, r.value);
      }
    } catch {}
  })();
  const models = await withTimeout(
    q.supportedModels(),
    60_000,
    "supportedModels",
  );
  const tModels = Date.now() - t0;
  const initRes = await withTimeout(
    q.initializationResult(),
    30_000,
    "initializationResult",
  );
  const acct = await withTimeout(q.accountInfo(), 30_000, "accountInfo");
  run.log(`${label}:models`, models);
  run.log(`${label}:init`, initRes);
  run.note(
    `${label}: supportedModels in ${tModels}ms (${models.length}) before any prompt; messages seen before prompt: ${JSON.stringify(seen.map((m) => m.type + (m.subtype ? `/${m.subtype}` : "")))}`,
  );
  const files = touched();
  run.note(
    `${label}: files touched under ~/.claude/projects after catalogue: ${JSON.stringify(files.map((f) => f.replace(homedir(), "~").slice(-80)))}; project dir exists: ${existsSync(projDirOf(cwd))}`,
  );
  let ctx: any;
  try {
    ctx = await withTimeout(
      q.getContextUsage({ detail: "summary" }),
      20_000,
      "getContextUsage",
    );
  } catch (e: any) {
    ctx = `ERR ${e.message}`;
  }
  run.log(`${label}:ctx`, ctx);
  return {
    q,
    h,
    models,
    initRes,
    acct,
    seen,
    ctx,
    stop: () => {
      pump = false;
    },
    it,
    files,
  };
}

const A = await catalogue("A held-open (user CLI)", {
  pathToClaudeCodeExecutable: CLAUDE,
  settingSources: [],
});
run.note(`supportedModels: ${short(A.models, 2500)}`);
run.note(`initializationResult keys: ${Object.keys(A.initRes).join(", ")}`);
run.note(
  `initializationResult.account: ${short(A.initRes.account)}  accountInfo(): ${short(A.acct)}`,
);
run.note(
  `initializationResult: output_style=${A.initRes.output_style} agents=${A.initRes.agents?.length} commands=${A.initRes.commands?.length} models=${A.initRes.models?.length} claude_code_version=${A.initRes.claude_code_version} fast_mode_state=${A.initRes.fast_mode_state}`,
);
run.note(`getContextUsage before any prompt: ${short(A.ctx, 600)}`);
run.check(
  "catalogue obtainable before first prompt (held-open stream)",
  A.models.length > 0,
  A.models.map((m) => m.value),
);
run.check(
  "no SDKMessage (init) emitted before the first prompt",
  !A.seen.some((m) => m.type === "system" && m.subtype === "init"),
  A.seen.map((m) => m.type),
);
run.check(
  "no session file written before first prompt",
  !A.files.some((f) => f.includes(".jsonl")),
  A.files,
);
run.check(
  "model rows carry effort metadata",
  A.models.some(
    (m) => m.supportsEffort !== undefined || m.supportedEffortLevels,
  ),
  A.models.map((m) => ({
    v: m.value,
    e: m.supportsEffort,
    l: m.supportedEffortLevels,
  })),
);

// Same session continues: first prompt + setModel mid-session + effort.
const _reader =
  (_q: any, it: AsyncIterator<any>) => async (send: () => void) => {
    send();
    while (true) {
      const { value: m, done } = await it.next();
      if (done) return null;
      run.log(`A:turn:${m.type}`, m);
      if (m.type === "result") return m;
    }
  };
// The background pump from catalogue() is still consuming `it`; stop and take over.
A.stop();
await new Promise((r) => setTimeout(r, 50));
const _answered: string[] = [];
const _models: { turn: string; model: string[]; usageKeys: string[] }[] = [];
async function nextResult(): Promise<any> {
  const msgs: any[] = [];
  while (true) {
    const { value: m, done } = await withTimeout(A.it.next(), 120_000, "next");
    if (done) return { msgs };
    run.log(`A:turn:${m.type}`, m);
    msgs.push(m);
    if (m.type === "result") return { result: m, msgs };
  }
}
const modelsOf = (msgs: any[]) => [
  ...new Set(
    msgs.filter((m) => m.type === "assistant").map((m) => m.message.model),
  ),
];
A.h.send("Reply with only: one");
// the pump may have consumed one pending it.next(); tolerate by checking the earlier-seen list
const r1 = await nextResult();
run.note(
  `turn 1 (haiku) assistant models: ${JSON.stringify(modelsOf(r1.msgs))} result=${r1.result?.result}`,
);
run.note(
  `files in workspace project dir after first prompt: ${JSON.stringify(touched().map((f) => f.replace(homedir(), "~").slice(-60)))}`,
);
await A.q.setModel("sonnet");
A.h.send("Reply with only: two");
const r2 = await nextResult();
run.note(
  `turn 2 after setModel('sonnet') assistant models: ${JSON.stringify(modelsOf(r2.msgs))} modelUsage keys: ${JSON.stringify(Object.keys(r2.result?.modelUsage ?? {}))}`,
);
run.check(
  "setModel mid-session changes the answering model",
  modelsOf(r2.msgs).some((m: any) => /sonnet/.test(m)),
  modelsOf(r2.msgs),
);
const ctx2 = await A.q.getContextUsage({ detail: "summary" });
run.log("A:ctx-after", ctx2);
run.note(
  `getContextUsage after turns keys: ${Object.keys(ctx2).join(", ")} total=${(ctx2 as any).totalTokens}/${(ctx2 as any).maxTokens} model=${(ctx2 as any).model}`,
);
try {
  await A.q.applyFlagSettings({ effortLevel: "low" });
  run.note("applyFlagSettings({effortLevel:'low'}) accepted");
} catch (e: any) {
  run.note(`applyFlagSettings effortLevel rejected: ${e.message}`);
}
try {
  await A.q.setMaxThinkingTokens(0);
  run.note("setMaxThinkingTokens(0) accepted");
} catch (e: any) {
  run.note(`setMaxThinkingTokens rejected: ${e.message}`);
}
A.h.send("Reply with only: three");
const r3 = await nextResult();
run.note(
  `turn 3 (effort low): models=${JSON.stringify(modelsOf(r3.msgs))} result=${r3.result?.result}`,
);
A.h.end();
A.q.close();

// supportedModels on bundled binary (no pathToClaudeCodeExecutable)
const B = await catalogue("B held-open (bundled binary)", {
  settingSources: [],
});
run.note(
  `bundled: models=${JSON.stringify(B.models.map((m) => m.value))} version=${B.initRes.claude_code_version}`,
);
B.stop();
B.h.end();
B.q.close();

// thinking / effort at startup
async function oneTurn(label: string, options: Partial<Options>) {
  const h = heldOpen();
  h.send("What is 17*23? Think briefly then answer with just the number.");
  const q = query({
    prompt: h.gen,
    options: {
      cwd: ws,
      model: "haiku",
      pathToClaudeCodeExecutable: CLAUDE,
      settingSources: [],
      persistSession: false,
      ...options,
    },
  });
  const types = new Set<string>();
  let ans = "",
    usage: any;
  for await (const m of q as AsyncIterable<any>) {
    run.log(`${label}:${m.type}`, m);
    if (m.type === "assistant")
      for (const b of m.message.content) types.add(b.type);
    if (m.type === "result") {
      ans = m.result;
      usage = m.modelUsage;
      break;
    }
  }
  h.end();
  q.close();
  run.note(
    `${label}: blocks=${[...types].join("/")} answer=${ans} thinkingTokens=${JSON.stringify(Object.values(usage ?? {}).map((u: any) => u.thinkingTokens))}`,
  );
  return types;
}
const t1 = await oneTurn("thinking enabled budget 2000", {
  thinking: { type: "enabled", budgetTokens: 2000 },
});
const t2 = await oneTurn("thinking disabled", {
  thinking: { type: "disabled" },
});
const _t3 = await oneTurn("effort high", { effort: "high" });
const _t4 = await oneTurn("thinking adaptive + effort low", {
  thinking: { type: "adaptive" },
  effort: "low",
});
run.note(
  `thinking enabled → thinking block seen: ${t1.has("thinking")} (nondeterministic)`,
);
run.note(
  `thinking disabled → thinking block seen: ${t2.has("thinking")} (haiku-5-5 supportsThinkingOff=false in catalogue)`,
);
run.finish();
process.exit(0);
