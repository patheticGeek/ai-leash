// Permission request shapes per kind, decisions, and the three modes.
import type {
  PermissionRequest,
  PermissionRequestResult,
} from "@microsoft/copilot-sdk";
import { startRun } from "../lib/run.ts";
import { MODEL, newClient, record, turn, types } from "./10-common.ts";

const run = startRun("copilot-10-permissions");
const client = await newClient();

type Policy = (req: PermissionRequest, n: number) => PermissionRequestResult;
let policy: Policy = () => ({ kind: "approve-once" });
const seenReqs: { req: PermissionRequest; inv: any }[] = [];

async function mk(mode: "manual" | "assisted" | "allow-all", tag: string) {
  seenReqs.length = 0;
  const session = await client.createSession({
    model: MODEL,
    workingDirectory: run.workspace,
    permissions: {
      mode,
      onRequest: (req, inv) => {
        seenReqs.push({ req, inv });
        const r = policy(req, seenReqs.length);
        run.log(`${tag}:onRequest`, { req, inv, decision: r });
        return r;
      },
    },
    events: { streaming: false },
  });
  record(run, session, tag);
  run.log(`${tag}:permissionModeResult`, session.permissionModeResult);
  run.note(
    `${tag} permissionModeResult=${JSON.stringify(session.permissionModeResult)}`,
  );
  return session;
}

async function scenario(
  name: string,
  mode: "manual" | "assisted" | "allow-all",
  prompts: string[],
  pol: Policy,
) {
  console.log(`\n== ${name} (${mode})`);
  policy = pol;
  const s = await mk(mode, name);
  for (const p of prompts) {
    try {
      const r = await turn(s, p, { timeoutMs: 120_000 });
      const reqs = seenReqs.map((x) => x.req.kind);
      run.note(
        `${name}: "${p.slice(0, 50)}" → onRequest kinds=[${reqs}] events=${[...new Set(types(r.evs))].join(",")}`,
      );
      run.log(`${name}:turn`, { p, text: r.text, reqKinds: reqs });
      const permEv = r.evs.filter(
        (e) =>
          e.type === "permission.requested" ||
          e.type === "permission.completed",
      );
      const starts = r.evs.filter((e) => e.type === "tool.execution_start");
      run.log(`${name}:correlation`, {
        permission: permEv.map((e) => ({
          type: e.type,
          id: (e.data as any).requestId,
          toolCallId: (e.data as any).permissionRequest?.toolCallId,
          result: (e.data as any).result,
        })),
        toolStarts: starts.map((e) => ({
          toolCallId: (e.data as any).toolCallId,
          toolName: (e.data as any).toolName,
        })),
      });
    } catch (e) {
      run.note(`${name}: ERROR ${(e as Error).message}`);
    }
  }
  await s.disconnect();
  return s;
}

// 1. Shape per kind, manual, approve-once.
await scenario(
  "kinds",
  "manual",
  [
    "Run the shell command `echo hi > out.txt` using the shell tool. Do nothing else.",
    "Run `ls` using the shell tool. Do nothing else.",
    "Create a file hello.txt containing 'hello' using your file edit/create tool. Then edit notes.txt replacing beta with BETA. Do nothing else.",
    "Read the file /etc/hostname with your file view tool and tell me its content in one word.",
    "Fetch https://example.com using your web fetch tool and tell me the page title only.",
  ],
  () => ({ kind: "approve-once" }),
);

// 2. reject with feedback.
await scenario(
  "reject",
  "manual",
  [
    "Run `echo nope > nope.txt` using the shell tool. Then tell me exactly what happened.",
  ],
  () => ({
    kind: "reject",
    feedback: "PROBE-FEEDBACK-XYZ: the user forbids writing files",
  }),
);

// 3. approve-for-session: does it suppress the next identical prompt?
await scenario(
  "forsession",
  "manual",
  [
    "Run `ls` using the shell tool. Do nothing else.",
    "Run `ls` again using the shell tool. Do nothing else.",
    "Run `echo second > b.txt` with the shell tool. Do nothing else.",
  ],
  (req) => {
    if (req.kind === "shell") {
      const ids = (req as any).commands?.map((c: any) => c.identifier) ?? [];
      return {
        kind: "approve-for-session",
        approval: { kind: "commands", commandIdentifiers: ids },
      } as any;
    }
    return { kind: "approve-for-session" } as any;
  },
);

// 4. modes
for (const mode of ["assisted", "allow-all"] as const) {
  await scenario(
    `mode-${mode}`,
    mode,
    [
      "Run `ls` using the shell tool. Do nothing else.",
      "Run `echo hi > m.txt` using the shell tool. Do nothing else.",
      "Run `rm -rf ./nonexistent-dir-xyz` using the shell tool. Do nothing else.",
      "Read /etc/hostname with your file view tool, one word answer.",
    ],
    () => ({ kind: "approve-once" }),
  );
}

// 5. live switching
console.log("\n== live switch");
policy = () => ({ kind: "approve-once" });
const s = await mk("manual", "switch");
const caps = await s.rpc.permissions.getCapabilities();
run.log("switch:capabilities", caps);
run.note(`capabilities ${JSON.stringify(caps)}`);
for (const m of ["assisted", "allow-all", "manual", "bogus"] as const) {
  try {
    const r = await s.rpc.permissions.setMode({ mode: m as any });
    run.log("switch:setMode", { m, r });
    run.note(`setMode(${m}) → ${JSON.stringify(r)}`);
  } catch (e) {
    run.note(`setMode(${m}) threw ${(e as Error).message}`);
  }
}
run.note(`getMode → ${JSON.stringify(await s.rpc.permissions.getMode())}`);
await s.rpc.permissions.setMode({ mode: "allow-all" });
seenReqs.length = 0;
const r = await turn(
  s,
  "Run `echo switched > sw.txt` using the shell tool. Do nothing else.",
);
run.note(
  `after switch to allow-all: onRequest count=${seenReqs.length}; types=${[...new Set(types(r.evs))]}`,
);
await s.disconnect();
await client.stop();
run.finish();
process.exit(0);
