// Live: what a continued sub-agent does, over ACP stdio against a real
// adapter binary. Phase A creates a session at Full access and runs a turn;
// then each later phase is a fresh process resuming it:
//  old: session/resume (no picks) → set_config_option full-access → prompt
//  new: session/resume with configOptions full-access → prompt
// Usage: node acp-resume.ts <adapter bin.js> <phases e.g. A,old,new> [model-substring]
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const [bin, phasesArg, modelHint = "haiku"] = process.argv.slice(2);
const cwd = new URL(
  "../../scratch/acp-resume/",
  import.meta.url,
).pathname.replace(/\/$/, "");
const t0 = Date.now();
const ts = () => `${((Date.now() - t0) / 1000).toFixed(2)}s`;

function start() {
  const p = spawn("node", [bin], { stdio: ["pipe", "pipe", "pipe"] });
  p.stderr.on("data", (d) => process.stderr.write(`    [stderr] ${d}`));
  let id = 0;
  const pending = new Map<number, (m: any) => void>();
  const updates: any[] = [];
  const listeners: ((u: any) => void)[] = [];
  createInterface({ input: p.stdout }).on("line", (line) => {
    const m = JSON.parse(line);
    if (m.id !== undefined && !m.method)
      pending.get(m.id)?.(m), pending.delete(m.id);
    else if (m.method === "session/update") {
      updates.push(m.params.update);
      for (const l of listeners) l(m.params.update);
    } else if (m.id !== undefined) {
      console.log(`${ts()}   agent asked ${m.method}; refusing`);
      p.stdin.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: m.id,
          error: { code: -32601, message: "no" },
        }) + "\n",
      );
    }
  });
  const req = (method: string, params: any) =>
    new Promise<any>((res, rej) => {
      const i = ++id;
      pending.set(i, (m) =>
        m.error
          ? rej(new Error(`${method}: ${JSON.stringify(m.error)}`))
          : res(m.result),
      );
      p.stdin.write(
        JSON.stringify({ jsonrpc: "2.0", id: i, method, params }) + "\n",
      );
    });
  const idle = (from: number) =>
    new Promise<any>((res) => {
      const check = () =>
        updates
          .slice(from)
          .find(
            (u) => u.sessionUpdate === "state_update" && u.state === "idle",
          );
      const hit = check();
      if (hit) return res(hit);
      listeners.push(() => {
        const h = check();
        if (h) res(h);
      });
    });
  return { p, req, updates, idle, kill: () => p.kill() };
}

async function init(c: ReturnType<typeof start>) {
  await c.req("initialize", {
    protocolVersion: 2,
    info: { name: "repro", version: "0" },
    capabilities: {},
  });
}

async function turn(
  c: ReturnType<typeof start>,
  sessionId: string,
  text: string,
) {
  const mark = c.updates.length;
  const t = Date.now();
  await c.req("session/prompt", {
    sessionId,
    prompt: [{ type: "text", text }],
  });
  const end = await c.idle(mark);
  const reply = c.updates
    .slice(mark)
    .filter((u) => u.sessionUpdate === "agent_message_chunk")
    .map((u) => u.content?.text ?? "")
    .join("");
  console.log(
    `${ts()}   turn ended in ${((Date.now() - t) / 1000).toFixed(1)}s: stopReason=${end.stopReason}${end.error ? ` error=${JSON.stringify(end.error.message)}` : ""} reply=${JSON.stringify(reply.slice(0, 80))}`,
  );
  return { end, reply };
}

const level = {
  configId: "permission-level",
  type: "id",
  value: "full-access",
};
let sessionId = process.env.SESSION ?? "";
let model: any;
const results: Record<string, boolean> = {};
for (const phase of phasesArg.split(",")) {
  console.log(`${ts()} phase ${phase}`);
  const c = start();
  try {
    await init(c);
    if (phase === "A") {
      const opts = await c.req("session/options", { cwd });
      const m = opts.configOptions.find((o: any) => o.id === "model");
      const vals = (m?.options ?? []).flatMap((o: any) =>
        o.options ? o.options : [o],
      );
      const v = vals.find((o: any) =>
        `${o.value} ${o.name}`.toLowerCase().includes(modelHint),
      );
      model = v && { configId: "model", type: "id", value: v.value };
      console.log(`${ts()}   model ${v?.value ?? "(default)"}`);
      const r = await c.req("session/new", {
        cwd,
        mcpServers: [],
        configOptions: [level, ...(model ? [model] : [])],
      });
      sessionId = r.sessionId;
      console.log(`${ts()}   session ${sessionId}`);
      const { reply } = await turn(
        c,
        sessionId,
        "Reply with just the word ONE. No tools.",
      );
      results[phase] = reply.includes("ONE");
    } else {
      const picks = phase === "new" ? [level, ...(model ? [model] : [])] : [];
      await c.req("session/resume", {
        sessionId,
        cwd,
        mcpServers: [],
        configOptions: picks,
      });
      if (phase === "old") {
        await c.req("session/set_config_option", { sessionId, ...level });
        if (model)
          await c.req("session/set_config_option", { sessionId, ...model });
      }
      const word = phase.toUpperCase();
      const { end, reply } = await turn(
        c,
        sessionId,
        `Reply with just the word ${word}. No tools.`,
      );
      results[phase] = end.stopReason === "end_turn" && reply.includes(word);
    }
  } catch (e) {
    console.log(`${ts()}   FAILED ${e}`);
    results[phase] = false;
  } finally {
    c.kill();
    await new Promise((r) => setTimeout(r, 500));
  }
}
console.log(`RESULT ${JSON.stringify(results)} session=${sessionId}`);
process.exit(0);
