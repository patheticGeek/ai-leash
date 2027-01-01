// Edge cases for seeded history: foreign tool names, orphan tool_use (interrupted), thinking-less, minimal fields.

import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { InMemorySessionStore } from "@anthropic-ai/claude-agent-sdk";
import { startRun } from "../lib/run.ts";
import { turn } from "./29-lib.ts";

const run = startRun("claude-24-foreign-edge");
const cwd = realpathSync(run.workspace);
const projectKey = cwd.replace(/[^a-zA-Z0-9]/g, "-");
const store = new InMemorySessionStore();
function mk(sessionId: string, entries: any[]) {
  let parent: string | null = null;
  return entries.map((e, i) => {
    const uuid = randomUUID();
    const out = {
      parentUuid: parent,
      isSidechain: false,
      type: e.role,
      uuid,
      timestamp: new Date(Date.now() - 1000 * (20 - i)).toISOString(),
      sessionId,
      cwd,
      userType: "external",
      version: "2.1.309",
      message:
        e.role === "user"
          ? { role: "user", content: e.content }
          : {
              id: `msg_f${i}`,
              type: "message",
              role: "assistant",
              model: "claude-haiku-5-5",
              stop_reason: "end_turn",
              stop_sequence: null,
              usage: { input_tokens: 1, output_tokens: 1 },
              content: e.content,
            },
    };
    parent = uuid;
    return out;
  });
}
async function variant(name: string, entries: any[], q: string) {
  const sid = randomUUID();
  await store.append({ projectKey, sessionId: sid }, mk(sid, entries));
  const r = await turn(run, name, q, {
    cwd,
    resume: sid,
    tools: [],
    sessionStore: store,
  }).catch((e) => ({
    text: `ERR ${String(e).slice(0, 300)}`,
    msgs: [] as any[],
    sid: "",
  }));
  run.note(`${name}: ${r.text.replace(/\n/g, " ").slice(0, 300)}`);
  return r.text;
}
const t = (text: string) => ({ type: "text", text });
// 1. foreign tool name + id format, multiple tool calls in one assistant message (merged), result as text content
const a = await variant(
  "foreign-tool-name",
  [
    { role: "user", content: [t("list files")] },
    {
      role: "assistant",
      content: [
        {
          type: "tool_use",
          id: "call_abc123",
          name: "copilot_shell",
          input: { cmd: "ls", mode: "sync" },
        },
      ],
    },
    {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "call_abc123",
          content: "alpha.txt\nbeta.txt",
        },
      ],
    },
    { role: "assistant", content: [t("Found alpha.txt and beta.txt.")] },
  ],
  "Which tool name did the earlier call use and what files were listed? One line.",
);
run.check(
  "foreign tool name/id round-trips",
  /copilot_shell/.test(a) && /alpha/.test(a),
  a,
);
// 2. orphan tool_use (interrupted, no result)
const b = await variant(
  "orphan-tool-use",
  [
    { role: "user", content: [t("run a long build")] },
    {
      role: "assistant",
      content: [
        {
          type: "tool_use",
          id: "toolu_orphan1",
          name: "Bash",
          input: { command: "make all" },
        },
      ],
    },
  ],
  "Did the build finish? One line.",
);
run.note(`orphan tool_use: ${/ERR/.test(b) ? "API/CLI error" : "accepted"}`);
// 3. tool_result with no matching tool_use
const c = await variant(
  "orphan-tool-result",
  [
    { role: "user", content: [t("hi")] },
    { role: "assistant", content: [t("hello")] },
    {
      role: "user",
      content: [
        { type: "tool_result", tool_use_id: "toolu_nomatch", content: "stray" },
      ],
    },
    { role: "assistant", content: [t("ok")] },
  ],
  "Say 'pong'.",
);
run.note(
  `orphan tool_result: ${/ERR/.test(c) ? "error" : "accepted/repaired"}`,
);
// 4. history that ends on an assistant message with trailing user-less (normal) and images? skip. Large history
const big = Array.from({ length: 200 }, (_, i) => [
  { role: "user", content: [t(`Q${i}: item ${i} is ${i * 3}`)] },
  { role: "assistant", content: [t(`A${i}: noted ${i * 3}`)] },
]).flat();
const d = await variant("big-200-turns", big, "What is item 137? Number only.");
run.check("400-entry seeded history usable", /411/.test(d), d);
run.finish();
