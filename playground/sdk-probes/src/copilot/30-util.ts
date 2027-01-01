// Shared helpers for the 3x config probes.
import {
  approveAll,
  CopilotClient,
  type CopilotSession,
  type SessionEvent,
} from "@microsoft/copilot-sdk";
import type { Run } from "../lib/run.ts";
import { withTimeout } from "../lib/run.ts";

export const MODEL = process.env.PROBE_MODEL ?? "auto";
export { approveAll, CopilotClient };

export function track(run: Run, session: CopilotSession, tag: string) {
  const events: SessionEvent[] = [];
  const off = session.on((e: SessionEvent) => {
    events.push(e);
    run.log(`${tag}:${e.type}`, e);
  });
  return { events, off };
}

export async function turn(
  session: CopilotSession,
  prompt: string,
  ms = 120_000,
) {
  let text = "";
  const done = new Promise<void>((resolve) => {
    const off = session.on((e: SessionEvent) => {
      if (e.type === "assistant.message")
        text += (e.data as { content?: string }).content ?? "";
      if (e.type === "session.idle") {
        off();
        resolve();
      }
    });
  });
  await session.send({ prompt });
  await withTimeout(done, ms, prompt);
  return text;
}

export function sysPrompt(events: SessionEvent[]): string {
  const e = events.find((x) => x.type === "system.message");
  return e ? JSON.stringify(e.data) : "";
}
