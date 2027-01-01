// Item 5: session.rpc.history.importConversation — shapes, no execution, no model call, model-visible.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { startRun } from "../lib/run.ts";
import { approveAllPerm, MODEL, newClient, slim, turn } from "./20-common.ts";

const run = startRun("copilot-24-import");
const client = await newClient();
const session = await client.createSession({
  model: MODEL,
  workingDirectory: run.workspace,
  permissions: approveAllPerm,
});
const live: any[] = [];
const _perms: any[] = [];
session.on((e) => live.push(slim(e)));
const before = await session.getEvents();
const events = [
  {
    type: "user.message",
    data: { content: "Please write SECRET-42 into x.txt" },
  },
  {
    type: "assistant.message",
    data: {
      messageId: "imp-m1",
      content: "I'll write it.",
      model: "other-agent-model",
      turnId: "t1",
      toolRequests: [
        {
          name: "Bash",
          toolCallId: "imp-call-1",
          arguments: { command: "echo SECRET-42 > x.txt" },
        },
      ],
    },
  },
  {
    type: "tool.execution_start",
    data: {
      toolCallId: "imp-call-1",
      toolName: "Bash",
      arguments: { command: "echo SECRET-42 > x.txt" },
      turnId: "t1",
    },
  },
  {
    type: "tool.execution_complete",
    data: {
      toolCallId: "imp-call-1",
      success: true,
      turnId: "t1",
      result: { content: "(no output)" },
    },
  },
  {
    type: "assistant.message",
    data: {
      messageId: "imp-m2",
      content: "Done: x.txt now holds the secret.",
      turnId: "t1",
    },
  },
];
const t0 = Date.now();
let res: unknown;
try {
  res = await (session as any).rpc.history.importConversation({ events });
} catch (e) {
  res = { error: (e as Error).message };
}
run.note(`import (${Date.now() - t0}ms) result: ${JSON.stringify(res)}`);
await new Promise((r) => setTimeout(r, 1500));
const after = await session.getEvents();
const added = after.filter((e) => !before.some((b) => b.id === e.id));
run.log("imported-events", added);
console.log(
  added
    .map((e) => JSON.stringify(e))
    .join("\n")
    .slice(0, 6000),
);
run.check(
  "x.txt NOT created (no tool executed)",
  !existsSync(join(run.workspace, "x.txt")),
);
run.check(
  "no model call during import (no model.call_start / assistant.usage / turn_start)",
  !live.some((e) => /model\.call|assistant\.usage|turn_start/.test(e.type)),
  live.map((e) => e.type),
);
run.check(
  "no permission request during import",
  !live.some((e) => /permission/.test(e.type)),
  live.map((e) => e.type),
);
run.note(`live types during import: ${live.map((e) => e.type).join(",")}`);
const _ids = added.map((e) => e.id);
run.check(
  "runtime generated event ids + parentId chain",
  added.every((e, i) => e.id && (i === 0 || e.parentId === added[i - 1].id)),
  added.map((e) => [e.type, e.id.slice(0, 6), e.parentId?.slice(0, 6)]),
);
run.check(
  "assistant.message messageId preserved",
  added.some((e) => (e.data as any).messageId === "imp-m1"),
);

// follow-up
live.length = 0;
const q = await turn(
  run,
  session,
  "From our earlier conversation: what secret value did the tool write to which file? Do not use any tools; answer from the conversation only. Reply as VALUE in FILE.",
);
run.check(
  "follow-up answers from imported history",
  /SECRET-42/.test(q.text) && /x\.txt/.test(q.text),
  q.text,
);
run.check(
  "x.txt still absent after follow-up (no re-execution)",
  !existsSync(join(run.workspace, "x.txt")),
);
run.check(
  "follow-up made no tool call",
  !live.some((e) => /tool\.execution_start/.test(e.type)),
  live.filter((e) => /tool/.test(e.type)).map((e) => e.type),
);

// rewind points / resume
const pts = await (session as any).rpc.history.listRewindPoints();
run.note(
  `rewind points after import: ${JSON.stringify(pts.points?.map((p: any) => p.userMessage))}`,
);
const id = session.sessionId;
await session.disconnect();
const c2 = await newClient();
const rs = await c2.resumeSession(id, {
  workingDirectory: run.workspace,
  permissions: approveAllPerm,
});
const q2 = await turn(
  run,
  rs,
  "Which filename did the earlier tool call write to, and what was the exact shell command? No tools; answer from conversation.",
);
run.check(
  "imported history survives cold resume",
  /x\.txt/.test(q2.text),
  q2.text,
);

// shape probes on fresh sessions
async function tryImport(label: string, evs: unknown[]) {
  const s = await c2.createSession({
    model: MODEL,
    workingDirectory: run.workspace,
    permissions: approveAllPerm,
  });
  try {
    const r = await (s as any).rpc.history.importConversation({ events: evs });
    const ev = await s.getEvents();
    run.note(
      `shape ${label}: OK ${JSON.stringify(r)} types=${ev
        .filter((e) => !/^session\./.test(e.type))
        .map((e) => e.type)
        .join(",")}`,
    );
  } catch (e) {
    run.note(`shape ${label}: ERROR ${(e as Error).message.slice(0, 400)}`);
  }
  await s.disconnect();
  await c2.deleteSession(s.sessionId);
}
await tryImport("empty events", []);
await tryImport("assistant first (no user)", [
  { type: "assistant.message", data: { messageId: "a", content: "hi" } },
]);
await tryImport("tool result without start", [
  {
    type: "tool.execution_complete",
    data: { toolCallId: "zz", success: true, result: { content: "x" } },
  },
]);
await tryImport("tool failure", [
  { type: "user.message", data: { content: "u" } },
  {
    type: "assistant.message",
    data: {
      messageId: "a",
      content: "",
      toolRequests: [{ name: "Bash", toolCallId: "c1", arguments: {} }],
    },
  },
  {
    type: "tool.execution_start",
    data: { toolCallId: "c1", toolName: "Bash" },
  },
  {
    type: "tool.execution_complete",
    data: {
      toolCallId: "c1",
      success: false,
      error: { message: "boom", code: "E1" },
    },
  },
]);
await tryImport("unknown type", [
  { type: "assistant.reasoning", data: { content: "thinking" } },
]);
await tryImport("blob attachment", [
  {
    type: "user.message",
    data: {
      content: "look",
      attachments: [
        {
          type: "blob",
          mimeType: "image/png",
          displayName: "p.png",
          data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
        },
      ],
    },
  },
]);
await tryImport("file attachment type", [
  {
    type: "user.message",
    data: {
      content: "look",
      attachments: [{ type: "file", path: "/etc/hostname" }],
    },
  },
]);
await tryImport("missing content", [{ type: "user.message", data: {} }]);
await tryImport("tool_request w/o complete (dangling)", [
  { type: "user.message", data: { content: "u" } },
  {
    type: "assistant.message",
    data: {
      messageId: "a",
      content: "",
      toolRequests: [{ name: "Bash", toolCallId: "c9", arguments: {} }],
    },
  },
]);
await tryImport("import into session after a real turn is covered above", [
  { type: "user.message", data: { content: "u2" } },
]);
await rs.disconnect();
await c2.deleteSession(id);
await c2.stop();
await client.stop();
run.finish();
process.exit(0);
