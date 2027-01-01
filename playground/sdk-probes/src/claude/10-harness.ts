// Shared helper for the Claude probes: runs one query, logs every SDK message,
// returns a compact digest. Named 1x so it stays inside the probe naming rule.
import {
  type Options,
  type Query,
  query,
  type SDKMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { CLAUDE } from "../lib/claude.ts";
import type { Run } from "../lib/run.ts";

export { CLAUDE };

export interface Digest {
  text: string;
  result?: any;
  system?: any;
  toolUses: { name: string; input: unknown; id: string }[];
  toolResults: { id: string; content: unknown; is_error?: boolean }[];
  denied: any[];
  types: string[];
  q: Query;
  error?: string;
}

export async function go(
  run: Run,
  tag: string,
  prompt: string,
  opts: Partial<Options>,
  during?: (q: Query, m: SDKMessage) => Promise<void> | void,
): Promise<Digest> {
  const q = query({
    prompt,
    options: {
      cwd: run.workspace,
      model: "haiku",
      pathToClaudeCodeExecutable: CLAUDE,
      settingSources: [],
      maxTurns: 6,
      ...opts,
    } as Options,
  });
  const d: Digest = {
    text: "",
    toolUses: [],
    toolResults: [],
    denied: [],
    types: [],
    q,
  };
  try {
    for await (const m of q) {
      const mm = m as any;
      run.log(`${tag}:${mm.type}${mm.subtype ? `.${mm.subtype}` : ""}`, m);
      d.types.push(`${mm.type}${mm.subtype ? `.${mm.subtype}` : ""}`);
      if (mm.type === "system" && mm.subtype === "init") d.system = mm;
      if (mm.type === "system" && mm.subtype === "permission_denied")
        d.denied.push(mm);
      if (mm.type === "assistant")
        for (const b of mm.message.content) {
          if (b.type === "text") d.text += b.text;
          if (b.type === "tool_use")
            d.toolUses.push({ name: b.name, input: b.input, id: b.id });
        }
      if (mm.type === "user" && Array.isArray(mm.message?.content))
        for (const b of mm.message.content)
          if (b.type === "tool_result")
            d.toolResults.push({
              id: b.tool_use_id,
              content: b.content,
              is_error: b.is_error,
            });
      if (mm.type === "result") d.result = mm;
      await during?.(q, m);
    }
  } catch (e) {
    d.error = String((e as Error).message).slice(0, 300);
    run.log(`${tag}:THROWN`, {
      message: (e as Error).message,
      name: (e as Error).name,
    });
  }
  return d;
}

export const j = (v: unknown, n = 600) => {
  const s = JSON.stringify(v);
  return s && s.length > n ? `${s.slice(0, n)}…` : s;
};
