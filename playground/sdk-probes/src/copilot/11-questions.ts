// ask_user: legacy (onUserInputRequest) and elicitation variant (onElicitationRequest).
import { startRun } from "../lib/run.ts";
import { MODEL, newClient, record, turn } from "./10-common.ts";

const run = startRun("copilot-11-questions");
const client = await newClient();
const PROMPT_ONE =
  "Use your ask_user tool to ask me which colour I prefer, offering exactly the choices red, green, blue. Then reply with 'You chose: <answer>' (or say what happened if I did not answer).";
const PROMPT_TWO =
  "Use your ask_user tool to ask me TWO things: (1) which language I prefer: Python or Rust (multiple choice), and (2) which of these I want enabled, any number: lint, test, docs (multi-select if the tool supports it). Ask them in one ask_user call if possible. Then summarize my answers in one line, or say what happened.";

async function legacy(label: string, prompt: string, answer: (q: any) => any) {
  console.log(`\n== legacy ${label}`);
  const calls: any[] = [];
  const s = await client.createSession({
    model: MODEL,
    workingDirectory: run.workspace,
    permissions: {
      mode: "allow-all",
      onRequest: () => ({ kind: "approve-once" }),
    },
    interaction: {
      onUserInputRequest: (req, inv) => {
        calls.push(req);
        const r = answer(req);
        run.log(`legacy-${label}:onUserInputRequest`, { req, inv, answer: r });
        return r;
      },
    },
  });
  const evs = record(run, s, `legacy-${label}`);
  const t = await turn(s, prompt, { timeoutMs: 120_000 }).catch((e) => ({
    text: `ERR ${e.message}`,
    evs,
  }));
  run.note(
    `legacy-${label}: handler calls=${calls.length}; reply=${JSON.stringify(t.text.slice(0, 200))}`,
  );
  const rel = evs.filter(
    (e) =>
      /user_input|elicitation|ask_user/.test(e.type) ||
      (e.type.startsWith("tool.execution") &&
        /ask_user/.test(JSON.stringify(e.data))),
  );
  run.log(`legacy-${label}:related`, rel);
  await s.disconnect();
}
await legacy("answer-choice", PROMPT_ONE, (q) => ({
  answer: q.choices?.[1] ?? "green",
  wasFreeform: false,
}));
await legacy("freeform", PROMPT_ONE, () => ({
  answer: "purple (freeform)",
  wasFreeform: true,
}));
await legacy("two", PROMPT_TWO, (q) => ({
  answer: q.choices?.[0] ?? "x",
  wasFreeform: false,
}));

async function elic(label: string, prompt: string, answer: (c: any) => any) {
  console.log(`\n== elicitation ${label}`);
  const calls: any[] = [];
  const s = await client.createSession({
    model: MODEL,
    workingDirectory: run.workspace,
    permissions: {
      mode: "allow-all",
      onRequest: () => ({ kind: "approve-once" }),
    },
    interaction: {
      askUserVariant: "elicitation",
      onElicitationRequest: (ctx) => {
        calls.push(ctx);
        const r = answer(ctx);
        run.log(`elic-${label}:onElicitationRequest`, { ctx, answer: r });
        return r;
      },
    },
  });
  run.log(`elic-${label}:capabilities`, s.capabilities);
  const evs = record(run, s, `elic-${label}`);
  const t = await turn(s, prompt, { timeoutMs: 120_000 }).catch((e) => ({
    text: `ERR ${e.message}`,
    evs,
  }));
  run.note(
    `elic-${label}: handler calls=${calls.length}; reply=${JSON.stringify(t.text.slice(0, 300))}`,
  );
  run.log(
    `elic-${label}:related`,
    evs.filter(
      (e) =>
        /user_input|elicitation|ask_user/.test(e.type) ||
        (e.type.startsWith("tool.execution") &&
          /ask_user/.test(JSON.stringify(e.data))),
    ),
  );
  await s.disconnect();
}
const pick = (c: any) => {
  const out: any = {};
  for (const [k, f] of Object.entries<any>(
    c.requestedSchema?.properties ?? {},
  )) {
    if (f.type === "array")
      out[k] = [(f.items.enum ?? f.items.anyOf.map((o: any) => o.const))[0]];
    else if (f.enum) out[k] = f.enum[0];
    else if (f.oneOf) out[k] = f.oneOf[0].const;
    else if (f.type === "boolean") out[k] = true;
    else out[k] = "text";
  }
  return { action: "accept", content: out };
};
await elic("accept", PROMPT_ONE, pick);
await elic("decline", PROMPT_ONE, () => ({ action: "decline" }));
await elic("cancel", PROMPT_ONE, () => ({ action: "cancel" }));
await elic("two", PROMPT_TWO, pick);

await client.stop();
run.finish();
process.exit(0);
