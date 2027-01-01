// Streaming input mode: multi-turn in one query (one process, one session id), interrupt() mid-turn,
// and what the stream looks like afterwards.
import { query } from "@anthropic-ai/claude-agent-sdk";
import { CLAUDE } from "../lib/claude.ts";
import { startRun, withTimeout } from "../lib/run.ts";

const run = startRun("claude-06-streaming");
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
  },
});
const it = q[Symbol.asyncIterator]() as AsyncIterator<any>;
async function untilResult(label: string, onMsg?: (m: any) => void) {
  const types = new Map<string, number>();
  let res: any;
  while (true) {
    const { value: m, done: d } = await withTimeout(it.next(), 120_000, label);
    if (d) return { types, res: null, ended: true };
    run.log(`${label}:${m.type}`, m);
    const k =
      m.type +
      (m.subtype ? `/${m.subtype}` : "") +
      (m.type === "stream_event" ? `/${m.event?.type}` : "");
    types.set(k, (types.get(k) ?? 0) + 1);
    onMsg?.(m);
    if (m.type === "result") {
      res = m;
      return { types, res, ended: false };
    }
  }
}
const sess = new Set<string>();
const t1 = await (send("Remember the number 42. Reply with only: ok"),
untilResult("t1", (m) => m.session_id && sess.add(m.session_id)));
run.note(
  `turn1 msg types: ${[...t1.types].map(([k, v]) => `${k}×${v}`).join(", ")} → ${t1.res?.result}`,
);
const t2 = await (send(
  "What number did I ask you to remember? Reply with only the number.",
),
untilResult("t2", (m) => m.session_id && sess.add(m.session_id)));
run.note(
  `turn2 → ${t2.res?.result}; num_turns=${t2.res?.num_turns} total_cost=${t2.res?.total_cost_usd} (cumulative) turn1 cost=${t1.res?.total_cost_usd}`,
);
run.check(
  "multi-turn in one query keeps context",
  /42/.test(t2.res?.result ?? ""),
  t2.res?.result,
);
run.check("single session_id across turns", sess.size === 1, [...sess]);
run.check(
  "result cost is cumulative across turns",
  (t2.res?.total_cost_usd ?? 0) > (t1.res?.total_cost_usd ?? 1),
  { t1: t1.res?.total_cost_usd, t2: t2.res?.total_cost_usd },
);

// interrupt mid-turn
send("Run the bash command `sleep 30` and then say done.");
const tI0 = Date.now();
let interrupted = false;
let intResp: any;
const t3 = await untilResult("t3", (m) => {
  if (
    !interrupted &&
    m.type === "assistant" &&
    m.message.content.some((b: any) => b.type === "tool_use")
  ) {
    interrupted = true;
    q.interrupt().then((r) => {
      intResp = r ?? "undefined";
      run.log("interrupt-response", r);
    });
  }
});
run.note(
  `interrupt: sent=${interrupted} response=${JSON.stringify(intResp)} turn ended after ${Date.now() - tI0}ms; result subtype=${t3.res?.subtype} is_error=${t3.res?.is_error} stop_reason=${t3.res?.stop_reason} terminal_reason=${t3.res?.terminal_reason} result=${JSON.stringify(t3.res?.result)?.slice(0, 120)}`,
);
run.note(
  `interrupt turn msg types: ${[...t3.types].map(([k, v]) => `${k}×${v}`).join(", ")}`,
);
run.check(
  "interrupt ended the turn well before the 30s sleep",
  Date.now() - tI0 < 25_000,
  Date.now() - tI0,
);
// session still usable after interrupt
const t4 = await (send("Reply with only: alive"), untilResult("t4"));
run.check(
  "session usable after interrupt",
  /alive/i.test(t4.res?.result ?? ""),
  t4.res?.result,
);
run.note(
  `after interrupt remembers 42? ${await (
    async () => {
      send("What number did I ask you to remember earlier? Only the number.");
      const r = await untilResult("t5");
      return r.res?.result;
    }
  )()}`,
);

// interrupt before any output (right after send)
send("Write a 500 word story about a leash.");
const tq = Date.now();
await new Promise((r) => setTimeout(r, 300));
await q.interrupt();
const t6 = await untilResult("t6");
run.note(
  `early interrupt: turn ended after ${Date.now() - tq}ms subtype=${t6.res?.subtype} result=${JSON.stringify(t6.res?.result)?.slice(0, 80)}`,
);
done = true;
wake?.();
q.close();
run.finish();
process.exit(0);
