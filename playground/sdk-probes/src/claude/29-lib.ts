// (helper for 2x probes)
import {
  type Options,
  query,
  type SDKMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { CLAUDE } from "../lib/claude.ts";
import type { Run } from "../lib/run.ts";

export const BASE: Options = {
  pathToClaudeCodeExecutable: CLAUDE,
  settingSources: [],
  model: "haiku",
  permissionMode: "bypassPermissions",
  allowDangerouslySkipPermissions: true,
};

export async function turn(
  run: Run,
  tag: string,
  prompt: string,
  options: Options,
) {
  const q = query({ prompt, options: { ...BASE, ...options } });
  const msgs: SDKMessage[] = [];
  let text = "";
  for await (const m of q) {
    msgs.push(m);
    run.log(
      `${tag}:${m.type}${"subtype" in m ? `/${(m as any).subtype}` : ""}`,
      m,
    );
    if (m.type === "assistant")
      for (const b of (m as any).message.content)
        if (b.type === "text") text += b.text;
  }
  const sid = (msgs.find((m) => m.type === "result") as any)
    ?.session_id as string;
  return { msgs, text, sid, q };
}
export const kinds = (msgs: SDKMessage[]) =>
  msgs.map((m) => `${m.type}${"subtype" in m ? `/${(m as any).subtype}` : ""}`);
