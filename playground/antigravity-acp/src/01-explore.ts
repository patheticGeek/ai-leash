// First contact: what a session offers, and what reaches the model.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { connect, INIT, workspace } from "./client.ts";
import { startMock } from "./mock-gemini.ts";

const ws = workspace("explore");
writeFileSync(join(ws.cwd, "AGENTS.md"), "Project rule: MARKER_AGENTS_MD\n");
const mock = await startMock(() => [
  { text: "Thinking about it", thought: true },
  { text: "Hello " },
  { text: "there." },
]);
const c = connect(ws, mock.url);
const show = (l: string, x: unknown) =>
  console.log(`\n## ${l}\n${JSON.stringify(x, null, 1)?.slice(0, 5000)}`);
show("init", (await c.call("initialize", INIT)).result?.agentCapabilities);
const s = await c.call("session/new", {
  cwd: ws.cwd,
  mcpServers: [],
  _meta: { antigravity: { systemPrompt: { append: "MARKER_APPEND" } } },
});
show("new", s);
const sid = s.result?.sessionId;
if (sid)
  show(
    "prompt",
    await c.call("session/prompt", {
      sessionId: sid,
      prompt: [{ type: "text", text: "hi" }],
    }),
  );
await new Promise((f) => setTimeout(f, 1500));
show("updates", c.updates());
writeFileSync(
  join(ws.run, "model-requests.json"),
  JSON.stringify(mock.requests, null, 1),
);
for (const r of mock.requests) {
  const t = JSON.stringify(r.body);
  console.log(
    r.url,
    t.length,
    "append",
    t.includes("MARKER_APPEND"),
    "agents.md",
    t.includes("MARKER_AGENTS_MD"),
    (r.body.tools ?? [])
      .flatMap((x: any) =>
        (x.functionDeclarations ?? []).map((f: any) => f.name),
      )
      .join(","),
  );
}
console.log(ws.run);
await c.close();
mock.close();
process.exit(0);
