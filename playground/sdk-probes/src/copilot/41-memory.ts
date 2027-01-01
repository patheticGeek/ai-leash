// Copilot memory: what the default session has, whether
// `state.memory.enabled: false` turns it off, and whether `storeMemory`
// reroutes the agent's memory writes to the host. Runs in a scratch folder
// OUTSIDE any git repo (and in a fresh local git repo) so the ai-leash repo's
// own AGENTS.md and memory can't leak in.
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionEvent } from "@microsoft/copilot-sdk";
import { short, startRun } from "../lib/run.ts";
import { CopilotClient, MODEL, track, turn } from "./30-util.ts";

const run = startRun("copilot-41-memory");

function scratch(git: boolean) {
  const dir = mkdtempSync(
    join(tmpdir(), `leash-mem-${git ? "git" : "plain"}-`),
  );
  writeFileSync(join(dir, "README.md"), "# scratch\n");
  if (git) {
    const env = {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_SYSTEM: "/dev/null",
    };
    execFileSync("git", ["init", "-q"], { cwd: dir, env });
    execFileSync(
      "git",
      [
        "-c",
        "user.name=probe",
        "-c",
        "user.email=probe@example.invalid",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "-qam",
        "init",
        "--allow-empty",
      ],
      { cwd: dir, env },
    );
  }
  return dir;
}

function memoryText(events: SessionEvent[]): string[] {
  const sys = events.find((e) => e.type === "system.message");
  const content =
    (sys?.data as { content?: string } | undefined)?.content ?? "";
  const hits: string[] = [];
  for (const m of content.matchAll(/[^\n]{0,160}memor[^\n]{0,200}/gi))
    hits.push(m[0]);
  return hits;
}

type Variant = {
  label: string;
  memory?: Record<string, unknown>;
  git: boolean;
};
const stored: unknown[] = [];
const variants: Variant[] = [
  { label: "default-plain", git: false },
  { label: "default-git", git: true },
  { label: "enabled-git", git: true, memory: { enabled: true } },
  { label: "disabled-git", git: true, memory: { enabled: false } },
  {
    label: "storeMemory-git",
    git: true,
    memory: {
      enabled: true,
      storeMemory: async (m: unknown) => {
        stored.push(m);
        run.log("storeMemory", m);
      },
    },
  },
];

const client = new CopilotClient({ mode: "coding-agent" });
await client.start();
const results: Record<string, unknown> = {};

for (const v of variants) {
  const cwd = scratch(v.git);
  const before = stored.length;
  const session = await client.createSession({
    model: MODEL,
    workingDirectory: cwd,
    permissions: { onRequest: () => ({ kind: "approve-once" }) },
    mcp: { disabledServers: ["github-mcp-server"] },
    ...(v.memory ? { state: { memory: v.memory } } : {}),
  } as never);
  const t = track(run, session, v.label);
  const reply = await turn(
    session,
    "Use your memory tool, if you have one, to store this fact for future sessions: the user's favourite colour is teal. Then answer in one line: did you have a memory tool, and what is its exact name? If you have none, say NONE.",
  );
  const meta = (await (session as any).rpc.tools.getCurrentMetadata()) as {
    tools?: { name: string }[];
  };
  const toolNames = (meta.tools ?? []).map((x) => x.name);
  const memTools = toolNames.filter((n) => /memor/i.test(n));
  const toolCalls = t.events
    .filter((e) => e.type === "tool.execution_start")
    .map((e) => (e.data as { toolName?: string }).toolName);
  const sysHits = memoryText(t.events);
  const memEvents = t.events
    .filter(
      (e) =>
        /memor/i.test(e.type) ||
        (/memor/i.test(JSON.stringify(e.data ?? "")) &&
          e.type !== "system.message"),
    )
    .map((e) => e.type);
  results[v.label] = {
    memTools,
    toolCalls,
    sysHits,
    memEvents: [...new Set(memEvents)],
    reply,
    storedDuringTurn: stored.length - before,
  };
  run.log(`result:${v.label}`, results[v.label]);
  run.note(
    `${v.label}: memory tools [${memTools.join(", ")}] · tool calls [${toolCalls.join(", ")}] · prompt mentions ${sysHits.length} · stored ${stored.length - before} · reply ${short(reply, 120)}`,
  );
  t.off();
  await session.disconnect();
}

const r = results as Record<
  string,
  { memTools: string[]; storedDuringTurn: number; sysHits: string[] }
>;
run.check(
  "default coding-agent session has a memory tool (git repo)",
  r["default-git"].memTools.length > 0,
  r["default-git"].memTools,
);
run.check(
  "memory.enabled:false removes the memory tools",
  r["disabled-git"].memTools.length === 0,
  r["disabled-git"].memTools,
);
run.check(
  "memory.enabled:false removes memory text from the system prompt",
  r["disabled-git"].sysHits.length === 0,
  r["disabled-git"].sysHits,
);
run.check(
  "storeMemory receives the agent's memory write",
  r["storeMemory-git"].storedDuringTurn > 0,
  stored[0],
);
await client.stop();
run.finish();
process.exit(0);
