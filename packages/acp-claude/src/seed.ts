import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { HistoryEntry } from "@ai-leash/acp-core";
import type {
  SessionStore,
  SessionStoreEntry,
} from "@anthropic-ai/claude-agent-sdk";
import type { SessionApi } from "./history.js";

/**
 * Seeding: another agent's conversation written as a Claude Code session,
 * which the SDK then resumes like any other (`resume`). Nothing in it runs:
 * Claude Code loads a transcript, it doesn't replay it
 * (`docs/research/portable-history-prototype.md`).
 *
 * The SDK has no import call, and its typings call the transcript's entry
 * shape "CLI-internal and not part of the SDK API surface"
 * (`SessionStoreEntry`). So this writes the few fields the probes showed
 * are needed, and reads the session back through the SDK before using it
 * (`writeSeed`): a format or a folder that changed fails `session/new`
 * instead of starting Claude with no memory of the conversation.
 *
 * The SDK's alpha `sessionStore` option could serve the same entries, but
 * it isn't used: a session resumed from a store runs in a temporary config
 * folder deleted when it ends, so a later `session/resume` wouldn't find
 * it, and that folder's copy of the login has no refresh token.
 */

/**
 * The model Claude Code puts on assistant messages no model wrote. No real
 * id would be true here, and `continueModel` skips this one on a resume.
 */
const SYNTHETIC_MODEL = "<synthetic>";

/**
 * The entries as transcript lines, one content block per line as Claude
 * Code writes them, chained by `parentUuid`. Tool calls become `tool_use` /
 * `tool_result` blocks, which the model reads as past calls; the tools it
 * can call come from the query's options only.
 */
export function toTranscript(
  entries: readonly HistoryEntry[],
  session: { sessionId: string; cwd: string; version: string },
): SessionStoreEntry[] {
  const out: SessionStoreEntry[] = [];
  const start = Date.now();
  const push = (
    type: "user" | "assistant",
    message: Record<string, unknown>,
  ) => {
    out.push({
      parentUuid: out.at(-1)?.uuid ?? null,
      isSidechain: false,
      userType: "external",
      ...session,
      type,
      uuid: randomUUID(),
      timestamp: new Date(start + out.length).toISOString(),
      message: { role: type, ...message },
    });
  };
  for (const e of entries) {
    // The API refuses empty text blocks.
    const text = e.text.trim() ? [{ type: "text", text: e.text }] : [];
    if (e.role === "user") {
      if (text.length) push("user", { content: text });
      continue;
    }
    // Ids of our own: another agent's may repeat, or hold characters the
    // API refuses.
    const calls = (e.toolCalls ?? []).map((c) => ({
      ...c,
      id: `toolu_${randomUUID().replaceAll("-", "")}`,
    }));
    const id = `msg_${randomUUID().replaceAll("-", "")}`;
    for (const block of [
      ...text,
      ...calls.map((c) => ({
        type: "tool_use",
        id: c.id,
        name: toolName(c.name),
        input: toolInput(c.arguments),
      })),
    ])
      push("assistant", {
        id,
        type: "message",
        model: SYNTHETIC_MODEL,
        stop_reason: calls.length ? "tool_use" : "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 0, output_tokens: 0 },
        content: [block],
      });
    for (const c of calls)
      push("user", {
        content: [
          {
            type: "tool_result",
            tool_use_id: c.id,
            // The API refuses an error result with no content.
            content: c.result.text || (c.result.success ? "" : "Failed"),
            is_error: !c.result.success,
          },
        ],
      });
  }
  return out;
}

/** A tool's name in the characters the API takes (`^[a-zA-Z0-9_-]{1,128}$`). */
function toolName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 128) || "tool";
}

/** `tool_use.input` is always an object; anything else goes in one. */
function toolInput(args: unknown): Record<string, unknown> {
  if (args === undefined || args === null) return {};
  return typeof args === "object" && !Array.isArray(args)
    ? (args as Record<string, unknown>)
    : { input: args };
}

/**
 * Writes `entries` as the session `sessionId` of `cwd`, for a query to
 * `resume`. Returns the file, or undefined when there was nothing to write.
 * Throws, leaving no file, when the SDK doesn't read back every message.
 */
export async function writeSeed(
  api: SessionApi,
  entries: readonly HistoryEntry[],
  session: { sessionId: string; cwd: string; version: string },
  env: Record<string, string | undefined>,
): Promise<string | undefined> {
  const lines = toTranscript(entries, session);
  if (!lines.length) return undefined;
  const { sessionId, cwd } = session;
  const dir = join(
    env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"),
    "projects",
    await projectKey(api, sessionId, cwd),
  );
  const file = join(dir, `${sessionId}.jsonl`);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  try {
    await writeFile(file, lines.map((l) => `${JSON.stringify(l)}\n`).join(""), {
      mode: 0o600,
      flag: "wx",
    });
    const read = await api.getSessionMessages(sessionId, { dir: cwd });
    if (
      read.length !== lines.length ||
      read.some((m, i) => m.uuid !== lines[i]?.uuid)
    )
      throw new Error(
        `Claude Code's session format changed: it read ${read.length} of the ${lines.length} messages of the earlier conversation`,
      );
  } catch (err) {
    await rm(file, { force: true });
    throw err;
  }
  return file;
}

/**
 * The folder name the SDK keeps `cwd`'s sessions under. It has no call for
 * it, but it's the `projectKey` a `SessionStore` is asked for, so a store
 * with nothing in it learns the name without copying the SDK's rule.
 */
async function projectKey(
  api: SessionApi,
  sessionId: string,
  cwd: string,
): Promise<string> {
  let key: string | undefined;
  const sessionStore: SessionStore = {
    append: async () => {},
    load: async (k) => {
      key = k.projectKey;
      return null;
    },
  };
  await api.getSessionMessages(sessionId, { dir: cwd, sessionStore });
  if (!key) throw new Error("The Claude Agent SDK named no session folder");
  return key;
}
