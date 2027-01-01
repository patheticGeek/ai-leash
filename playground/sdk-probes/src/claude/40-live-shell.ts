// What the SDK sends while a Bash call runs, foreground and in the
// background: tool_progress, task_* messages, stream events, and whether
// the (untyped on Query, typed as a control request) `get_task_output`
// returns the output so far. One haiku turn per case.
import { query } from "@anthropic-ai/claude-agent-sdk";
import { CLAUDE } from "../lib/claude.ts";
import { startRun, withTimeout } from "../lib/run.ts";

const run = startRun("claude-40-live-shell");
let wake = null as (() => void) | null;
const queue: any[] = [];
let done = false;
async function* gen() {
  while (true) {
    while (queue.length) yield queue.shift();
    if (done) return;
    await new Promise<void>((r) => (wake = r));
  }
}
const send = (text: string) => {
  queue.push({
    type: "user",
    message: { role: "user", content: text },
    parent_tool_use_id: null,
  });
  wake?.();
};

const q = query({
  prompt: gen(),
  options: {
    cwd: run.workspace,
    model: "haiku",
    pathToClaudeCodeExecutable: CLAUDE,
    settingSources: [],
    includePartialMessages: true,
    permissionMode: "bypassPermissions",
    allowDangerouslySkipPermissions: true,
    env: { ...process.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" },
  },
});
const anyQ = q as any;
run.note(`Query.getTaskOutput is ${typeof anyQ.getTaskOutput}`);
const it = q[Symbol.asyncIterator]() as AsyncIterator<any>;

// Poll get_task_output for every task the SDK reports, until it ends.
const polling = new Map<string, NodeJS.Timeout>();
const reads: Record<string, { t: number; output: string; total: number }[]> =
  {};
const t0 = Date.now();
function poll(taskId: string) {
  if (polling.has(taskId)) return;
  reads[taskId] = [];
  const tick = async () => {
    try {
      const r = await anyQ.getTaskOutput(taskId);
      run.log("get_task_output", { taskId, r });
      reads[taskId].push({
        t: Date.now() - t0,
        output: r?.output,
        total: r?.total_bytes,
      });
    } catch (e) {
      run.log("get_task_output:error", { taskId, e: String(e) });
      reads[taskId].push({ t: Date.now() - t0, output: `ERR ${e}`, total: -1 });
    }
  };
  void tick();
  polling.set(taskId, setInterval(tick, 700));
}
function stopPoll(taskId: string) {
  clearInterval(polling.get(taskId));
}

async function untilResult(label: string, extra?: (m: any) => boolean) {
  const types = new Map<string, number>();
  let gotResult = false;
  while (true) {
    const { value: m, done: d } = await withTimeout(it.next(), 180_000, label);
    if (d) return types;
    run.log(`${label}:${m.type}`, m);
    const k =
      m.type +
      (m.subtype ? `/${m.subtype}` : "") +
      (m.type === "stream_event" ? `/${m.event?.type}` : "");
    types.set(k, (types.get(k) ?? 0) + 1);
    if (m.type === "system" && m.subtype === "task_started") poll(m.task_id);
    if (m.type === "system" && m.subtype === "task_notification") {
      // One last read after the end.
      setTimeout(() => stopPoll(m.task_id), 800);
    }
    if (m.type === "result") gotResult = true;
    if (gotResult && (!extra || extra(m))) return types;
  }
}

const fmt = (types: Map<string, number>) =>
  [...types]
    .filter(([k]) => !k.startsWith("stream_event"))
    .map(([k, v]) => `${k}×${v}`)
    .join(", ");

send(
  "Run exactly this Bash command in the foreground (not in the background) and then reply with only: done\n\nfor i in 1 2 3; do echo line$i; sleep 2; done",
);
const fg = await untilResult("fg");
run.note(`foreground: ${fmt(fg)}`);

let notified = false;
send(
  "Run exactly this Bash command with run_in_background set to true, then reply with only: started\n\nfor i in 1 2 3 4; do echo bg$i; sleep 2; done",
);
const bg = await untilResult("bg");
run.note(`background turn: ${fmt(bg)}`);
// Keep reading until the background task's notification arrives (Claude
// Code may start a turn of its own for it).
const late = await untilResult("bg-late", (m) => {
  if (m.type === "system" && m.subtype === "task_notification") notified = true;
  return notified;
}).catch((e) => {
  run.note(`late: ${e}`);
  return new Map();
});
run.note(`after background turn: ${fmt(late)}`);
await new Promise((r) => setTimeout(r, 1500));
for (const t of polling.values()) clearInterval(t);
for (const [task, rs] of Object.entries(reads))
  run.note(
    `get_task_output ${task}: ${rs.map((r) => `${r.t}ms:${JSON.stringify(r.output)}`).join(" | ")}`,
  );
run.check(
  "get_task_output returned output while a task ran",
  Object.values(reads).some((rs) =>
    rs.some((r) => r.output && !r.output.startsWith("ERR")),
  ),
);
done = true;
wake?.();
q.close?.();
run.finish();
process.exit(0);
