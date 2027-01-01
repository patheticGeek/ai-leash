// Shared helpers for the 1x copilot interaction probes (no side effects on import).
import {
  CopilotClient,
  type CopilotSession,
  type SessionEvent,
} from "@microsoft/copilot-sdk";
import type { Run } from "../lib/run.ts";
import { withTimeout } from "../lib/run.ts";

export const MODEL = process.env.PROBE_MODEL ?? "auto";

export async function newClient() {
  const client = new CopilotClient({ mode: "coding-agent" });
  await client.start();
  return client;
}

/** Log every event of a session to the run log; returns the live event array. */
export function record(run: Run, session: CopilotSession, tag: string) {
  const events: SessionEvent[] = [];
  session.on((e: SessionEvent) => {
    events.push(e);
    run.log(`${tag}:${e.type}`, e);
  });
  return events;
}

/** Send a prompt and wait for session.idle. Resolves with assistant text and events of this turn. */
export async function turn(
  session: CopilotSession,
  prompt: string,
  opts: {
    agentMode?: "interactive" | "plan" | "autopilot";
    timeoutMs?: number;
  } = {},
) {
  let text = "";
  const evs: SessionEvent[] = [];
  const done = new Promise<void>((resolve) => {
    const off = session.on((e: SessionEvent) => {
      evs.push(e);
      if (e.type === "assistant.message")
        text += (e.data as { content?: string }).content ?? "";
      if (e.type === "session.idle") {
        off();
        resolve();
      }
    });
  });
  await session.send({
    prompt,
    ...(opts.agentMode ? { agentMode: opts.agentMode } : {}),
  });
  await withTimeout(done, opts.timeoutMs ?? 150_000, prompt);
  return { text, evs };
}

export const types = (evs: SessionEvent[]) => evs.map((e) => e.type);
