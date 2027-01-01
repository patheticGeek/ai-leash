// Shared helpers for the 2x history probes.
import {
  CopilotClient,
  type CopilotSession,
  type SessionEvent,
} from "@microsoft/copilot-sdk";
import { type Run, withTimeout } from "../lib/run.ts";

export const MODEL = process.env.PROBE_MODEL ?? "auto";

export async function newClient() {
  const c = new CopilotClient({ mode: "coding-agent" });
  await c.start();
  return c;
}

export function slim(e: SessionEvent) {
  const d = (e.data ?? {}) as Record<string, unknown>;
  const keep: Record<string, unknown> = {};
  for (const k of [
    "content",
    "toolName",
    "toolCallId",
    "turnId",
    "messageId",
    "interactionId",
    "success",
    "fromEventId",
    "toEventId",
    "eventsRemoved",
    "upToEventId",
    "reason",
    "name",
    "path",
  ]) {
    if (d[k] !== undefined)
      keep[k] =
        typeof d[k] === "string" && (d[k] as string).length > 80
          ? `${(d[k] as string).slice(0, 80)}…`
          : d[k];
  }
  return {
    id: e.id,
    parentId: e.parentId,
    type: e.type,
    eph: (e as { ephemeral?: boolean }).ephemeral,
    ...keep,
  };
}

export async function turn(
  run: Run,
  session: CopilotSession,
  prompt: string,
  ms = 180_000,
) {
  let text = "";
  const types: string[] = [];
  const done = new Promise<void>((resolve) => {
    const off = session.on((e: SessionEvent) => {
      types.push(e.type);
      if (e.type === "assistant.message")
        text += (e.data as { content?: string }).content ?? "";
      if (e.type === "session.idle") {
        off();
        resolve();
      }
    });
  });
  const messageId = await session.send({ prompt });
  await withTimeout(done, ms, prompt);
  run.log("turn", { prompt, messageId, text, types });
  return { messageId, text, types };
}

export const rejectAll = {
  mode: "manual" as const,
  onRequest: () => ({ kind: "reject" as const, feedback: "probe: no tools" }),
};

import { approveAll } from "@microsoft/copilot-sdk";
export const approveAllPerm = {
  mode: "manual" as const,
  onRequest: approveAll,
};
