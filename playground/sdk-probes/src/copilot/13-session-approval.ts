// Does approve-for-session suppress the next prompt? (shell w/ canOfferSessionApproval, write, read-outside, url)
import type { PermissionRequest } from "@microsoft/copilot-sdk";
import { startRun } from "../lib/run.ts";
import { MODEL, newClient, record, turn } from "./10-common.ts";

const run = startRun("copilot-13-session-approval");
const client = await newClient();
const reqs: PermissionRequest[] = [];
const session = await client.createSession({
  model: MODEL,
  workingDirectory: run.workspace,
  permissions: {
    mode: "manual",
    onRequest: (req, inv) => {
      reqs.push(req);
      const pr: any = inv.promptRequest;
      let d: any;
      if (req.kind === "shell")
        d = {
          kind: "approve-for-session",
          approval: {
            kind: "commands",
            commandIdentifiers: pr?.commandIdentifiers ?? [],
          },
        };
      else if (req.kind === "write")
        d = { kind: "approve-for-session", approval: { kind: "write" } };
      else if (req.kind === "read")
        d = { kind: "approve-for-session", approval: { kind: "read" } };
      else if (req.kind === "url")
        d = {
          kind: "approve-for-session",
          domain: new URL((req as any).url).hostname,
        };
      else d = { kind: "approve-for-session" };
      run.log("onRequest", { req, promptRequest: pr, decision: d });
      return d;
    },
  },
});
record(run, session, "s");
const steps = [
  "Run `touch a1.txt` with the shell tool. Do nothing else.",
  "Run `touch a2.txt` with the shell tool. Do nothing else.",
  "Run `mkdir d1` with the shell tool. Do nothing else.",
  "Create file w1.txt containing 'one' with your create tool. Do nothing else.",
  "Create file w2.txt containing 'two' with your create tool. Do nothing else.",
  "Fetch https://example.com with your web fetch tool. Reply 'ok'.",
  "Fetch https://example.com/ again with your web fetch tool. Reply 'ok'.",
];
for (const p of steps) {
  const before = reqs.length;
  try {
    await turn(session, p, { timeoutMs: 120_000 });
  } catch (e) {
    run.note(`ERR ${(e as Error).message}`);
  }
  const mine = reqs
    .slice(before)
    .map(
      (r) =>
        `${r.kind}${(r as any).fullCommandText ? `:${(r as any).fullCommandText}` : ""}${(r as any).canOfferSessionApproval !== undefined ? ` canOffer=${(r as any).canOfferSessionApproval}` : ""}`,
    );
  run.note(
    `${p.slice(0, 55)} → ${mine.length} request(s): ${mine.join(" | ")}`,
  );
}
await session.disconnect();
await client.stop();
run.finish();
process.exit(0);
