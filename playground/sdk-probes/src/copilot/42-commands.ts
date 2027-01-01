// Copilot's slash commands: what `rpc.commands.list` offers in an SDK
// session, and what invoking a few harmless, informational ones returns
// (`SlashCommandInvocationResult`: eight kinds). No prompt is sent unless a
// command returns `agent-prompt`, which this probe never submits.
//
//   node src/copilot/42-commands.ts            # list only
//   node src/copilot/42-commands.ts help usage # also invoke these
import { CopilotClient, type SessionEvent } from "@microsoft/copilot-sdk";
import { short, startRun } from "../lib/run.ts";

const run = startRun("copilot-42-commands");
const invoke = process.argv.slice(2);

const client = new CopilotClient({ mode: "coding-agent" });
await client.start();
const session = await client.createSession({
  workingDirectory: run.workspace,
  permissions: {
    mode: "manual",
    onRequest: (req) => {
      run.log("permission", req);
      return { kind: "reject", feedback: "probe: no tools" };
    },
  },
  state: { memory: { enabled: false } },
  events: {
    streaming: true,
    onEvent: (e: SessionEvent) => run.log(`event:${e.type}`, e),
  },
});
const rpc = (session as any).rpc;

const all = await rpc.commands.list({
  includeBuiltins: true,
  includeSkills: true,
  includeClientCommands: true,
});
run.log("list:all", all);
const plain = await rpc.commands.list();
run.log("list:default", plain);
run.note(
  `default list: ${plain.commands.length}; with everything: ${all.commands.length}`,
);
for (const c of all.commands)
  run.note(
    `/${c.name} [${c.kind}${c.source ? `/${c.source}` : ""}]${c.aliases?.length ? ` (${c.aliases.join(",")})` : ""}${c.input ? ` <${c.input.hint}${c.input.required ? "!" : ""}>` : ""} start=${c.availableAtSessionStart} during=${c.allowDuringAgentExecution}${c.experimental ? " exp" : ""} — ${short(c.description, 90)}`,
  );

for (const spec of invoke) {
  const [name, ...rest] = spec.split(":");
  const input = rest.join(":") || undefined;
  try {
    const r = await rpc.commands.invoke({ name, ...(input ? { input } : {}) });
    run.log(`invoke:${spec}`, r);
    run.note(`/${spec} → ${r.kind}: ${short(r, 600)}`);
  } catch (e) {
    run.log(`invoke:${spec}:error`, String(e));
    run.note(`/${spec} → error ${short(String(e), 300)}`);
  }
}
run.check("commands.list answered", Array.isArray(all.commands));
await session.disconnect?.();
await client.stop();
run.finish();
process.exit(0);
