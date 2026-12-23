import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HistoryEntry } from "@ai-leash/acp-core";
import { getSessionMessages } from "@anthropic-ai/claude-agent-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toTranscript } from "../src/seed.js";
import { type Fixture, harness, openV2, promptV2 } from "./replay.js";

/**
 * Seeding writes a session file in Claude Code's own format, so these read
 * it back with the real SDK's `getSessionMessages` (it starts no Claude
 * Code), in a config folder of the test's own.
 */

const quiet: Fixture = { source: "synthetic", notes: "", turns: [] };
const session = { sessionId: "s1", cwd: "/workspace", version: "0" };

const history: HistoryEntry[] = [
  { role: "user", text: "Make x.txt" },
  {
    role: "assistant",
    text: "On it.",
    toolCalls: [
      {
        id: "call|1",
        name: "Bash",
        arguments: { command: "echo SECRET > x.txt" },
        result: { success: true, text: "" },
      },
      {
        id: "call|2",
        name: "copilot.view",
        arguments: "y.txt",
        result: { success: false, text: "" },
      },
    ],
  },
  { role: "assistant", text: "Done." },
];

let config: string;
beforeEach(() => {
  config = mkdtempSync(join(tmpdir(), "acp-claude-seed-"));
  // The SDK reads its own environment, the engine the one it's given.
  vi.stubEnv("CLAUDE_CONFIG_DIR", config);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(config, { recursive: true, force: true });
});

function seeding() {
  const h = harness(quiet, { env: { CLAUDE_CONFIG_DIR: config } });
  h.sdk.reader = getSessionMessages;
  return h;
}

const files = () =>
  readdirSync(config, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => join(f.parentPath, f.name));

describe("seeding a session", () => {
  it("resumes the earlier conversation, before the first prompt", async () => {
    const h = seeding();
    const id = await openV2(h, {
      seedHistory: history,
      systemPrompt: "Be brief.",
      level: "auto-review",
      picks: { model: "opus" },
    });
    const read = await getSessionMessages(id, { dir: "/workspace" });
    expect(read.map((m) => m.type)).toEqual([
      "user",
      "assistant",
      "assistant",
      "assistant",
      "user",
      "user",
      "assistant",
    ]);
    const [file] = files();
    expect(file).toMatch(new RegExp(`/projects/[^/]+/${id}\\.jsonl$`));
    expect(statSync(file as string).mode & 0o777).toBe(0o600);

    // One Claude Code, resuming it with the session's usual options; the
    // seed itself was never sent.
    expect(h.sdk.sessions).toHaveLength(1);
    const q = h.sdk.sessions[0];
    expect(q?.options).toMatchObject({
      resume: id,
      model: "opus",
      permissionMode: "auto",
      systemPrompt: { append: "Be brief." },
    });
    expect(q?.options.sessionId).toBeUndefined();
    expect(q?.options.sessionStore).toBeUndefined();
    expect(q?.sent).toEqual([]);

    h.sdk.synthetic.push([
      {
        type: "result",
        subtype: "success",
        is_error: false,
        result: "ok",
        usage: {},
        modelUsage: {},
        permission_denials: [],
        uuid: "r1",
        session_id: id,
      },
    ]);
    await promptV2(h, id);
    expect(q?.sent.map((m) => m.message.content)).toEqual([
      [{ type: "text", text: "go" }],
    ]);
    h.close();
  });

  it("starts a plain session for an empty seed, or one with no text", async () => {
    for (const seedHistory of [[], [{ role: "user", text: " " }]]) {
      const h = seeding();
      const id = await openV2(h, { seedHistory });
      expect(h.sdk.sessions[0]?.options).toMatchObject({ sessionId: id });
      expect(h.sdk.sessions[0]?.options.resume).toBeUndefined();
      expect(files()).toEqual([]);
      h.close();
    }
  });

  it("fails, leaving nothing, when the SDK can't read the seed back", async () => {
    const h = seeding();
    h.sdk.reader = async (id, options) =>
      (await getSessionMessages(id, options)).slice(1);
    await expect(openV2(h, { seedHistory: history })).rejects.toThrow(
      /session format changed/,
    );
    expect(h.sdk.sessions).toEqual([]);
    expect(files()).toEqual([]);
    h.close();
  });

  it("leaves no session behind when Claude Code doesn't start", async () => {
    const h = seeding();
    // The catalog's query comes first: only the session's own start fails.
    await h.engine.catalog("/workspace");
    h.sdk.startError = "boom";
    await expect(openV2(h, { seedHistory: history })).rejects.toThrow(/boom/);
    expect(h.sdk.sessions[0]?.options.resume).toBeDefined();
    expect(files()).toEqual([]);
    h.close();
  });

  it("keeps a seeded session's model pick free on a resume", async () => {
    const h = seeding();
    const id = await openV2(h, { seedHistory: history });
    await h.agent.request("session/resume", {
      sessionId: id,
      cwd: "/workspace",
      mcpServers: [],
    } as never);
    const o = h.sdk.sessions.at(-1)?.options;
    expect(o).toMatchObject({ resume: id });
    expect(o?.model).toBeUndefined();
    h.close();
  });
});

describe("toTranscript", () => {
  const blocks = (entries: HistoryEntry[]) =>
    toTranscript(entries, session).map(
      (l) =>
        (l.message as { content: Record<string, unknown>[] }).content[0] ?? {},
    );

  it("chains one block per line", () => {
    const lines = toTranscript(history, session);
    expect(lines.map((l) => l.parentUuid)).toEqual([
      null,
      ...lines.slice(0, -1).map((l) => l.uuid),
    ]);
    // An assistant turn's lines are one API message
    const ids = lines.map((l) => (l.message as { id?: string }).id);
    expect(ids[1]).toBeDefined();
    expect(ids.slice(1, 4)).toEqual([ids[1], ids[1], ids[1]]);
    expect(ids[6]).not.toBe(ids[1]);
  });

  it("makes past calls the API accepts, each with its result", () => {
    const [, , bash, view, bashResult, viewResult] = blocks(history);
    expect(bash).toMatchObject({
      type: "tool_use",
      name: "Bash",
      input: { command: "echo SECRET > x.txt" },
    });
    expect(view).toMatchObject({
      name: "copilot_view",
      input: { input: "y.txt" },
    });
    expect(bash?.id).toMatch(/^[a-zA-Z0-9_-]+$/);
    expect(bash?.id).not.toBe(view?.id);
    expect(bashResult).toEqual({
      type: "tool_result",
      tool_use_id: bash?.id,
      content: "",
      is_error: false,
    });
    expect(viewResult).toEqual({
      type: "tool_result",
      tool_use_id: view?.id,
      content: "Failed",
      is_error: true,
    });
  });

  it("leaves out empty text", () => {
    expect(
      blocks([
        { role: "user", text: "" },
        {
          role: "assistant",
          text: "",
          toolCalls: [
            { id: "1", name: "Read", result: { success: true, text: "a" } },
          ],
        },
      ]).map((b) => b.type),
    ).toEqual(["tool_use", "tool_result"]);
  });
});
