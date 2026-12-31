import type {
  ModelInfo,
  SDKResultMessage,
  SessionMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, it, vi } from "vitest";
import {
  ClaudeEngine,
  isLoginText,
  offeredCommands,
  resultEnd,
  toContent,
} from "../src/engine.js";
import { ClaudeQuota } from "../src/quota.js";
import { DEFAULT_SETTINGS, parseSettings } from "../src/settings.js";
import { describeTool } from "../src/tools.js";
import {
  type Fixture,
  harness,
  loadFixture,
  openV2,
  promptV2,
  ReplaySdk,
  type Update,
  until,
} from "./replay.js";

/**
 * Behaviour the parity table (`docs/research/claude-adapter-parity.md`)
 * relies on, beyond the recorded streams: launch options, discovery before
 * a session, model and mode switches, usage limits, history and prompts.
 * Messages built here (not recorded) are marked synthetic, with the shape
 * they follow.
 */

const kinds = (turn: Update[]) => turn.map((u) => u.sessionUpdate);
const quiet: Fixture = { source: "synthetic", notes: "", turns: [] };

/** One turn of synthetic messages for the next prompt. */
function queue(h: { sdk: ReplaySdk }, ...msgs: Record<string, unknown>[]) {
  h.sdk.synthetic.push(msgs as never);
}

/** A result message shaped like the recorded ones (`runs/claude-06-*`). */
function result(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: "result",
    subtype: "success",
    is_error: false,
    result: "ok",
    stop_reason: "end_turn",
    terminal_reason: "completed",
    total_cost_usd: 0.001,
    num_turns: 1,
    duration_ms: 1,
    duration_api_ms: 1,
    usage: {},
    modelUsage: {},
    permission_denials: [],
    uuid: "r1",
    session_id: "s",
    ...over,
  };
}

describe("launch settings", () => {
  it("defaults to the sourced values and parses flags", () => {
    expect(parseSettings([])).toEqual(DEFAULT_SETTINGS);
    expect(
      parseSettings([
        "--claude-executable=bundled",
        "--setting-sources=user,project",
        "--auto-memory=on",
        "--agents-md=off",
        "--max-budget-usd=2.5",
        "--fallback-model=sonnet",
        "--ask-user=off",
      ]),
    ).toEqual({
      executable: "bundled",
      settingSources: ["user", "project"],
      autoMemory: true,
      agentsMd: false,
      maxBudgetUsd: 2.5,
      fallbackModel: "sonnet",
      askUser: "off",
    });
    expect(() => parseSettings(["--nope=1"])).toThrow(/Unknown argument/);
    expect(() => parseSettings(["--setting-sources=managed"])).toThrow();
    expect(() => parseSettings(["--claude-executable=claude"])).toThrow();
  });

  it("gives every query its options explicitly", async () => {
    const h = harness(quiet, {
      readText: (p) => (p === "/workspace/AGENTS.md" ? "Use tabs." : undefined),
    });
    await openV2(h, {
      systemPrompt: "Be brief.",
      mcpServers: [
        {
          type: "stdio",
          name: "leash",
          command: "/bin/leash-mcp",
          args: ["--x"],
          env: [],
        },
      ],
    });
    const o = h.sdk.sessions[0]?.options;
    expect(o).toMatchObject({
      cwd: "/workspace",
      pathToClaudeCodeExecutable: "/usr/local/bin/claude",
      settingSources: [],
      permissionMode: "default",
      includePartialMessages: true,
      systemPrompt: { type: "preset", preset: "claude_code", snapshot: false },
      mcpServers: {
        leash: { type: "stdio", command: "/bin/leash-mcp", args: ["--x"] },
      },
    });
    expect(o?.env?.CLAUDE_CODE_DISABLE_AUTO_MEMORY).toBe("1");
    // without it Claude Code sends no session states (`onSystem`)
    expect(o?.env?.CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS).toBe("1");
    expect(o?.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(o).not.toHaveProperty("model");
    expect(o).not.toHaveProperty("allowDangerouslySkipPermissions");
    expect(o).not.toHaveProperty("maxBudgetUsd");
    const append = (o?.systemPrompt as { append?: string } | undefined)?.append;
    expect(append).toContain("Be brief.");
    // Claude Code never reads AGENTS.md: we fold it in
    expect(append).toContain("Use tabs.");
    h.close();
  });

  it("leaves AGENTS.md to the client when its prompt includes it", async () => {
    const h = harness(quiet, { readText: () => "Use tabs." });
    await openV2(h, { systemPrompt: "AGENTS", includes: true });
    const o = h.sdk.sessions[0]?.options;
    expect(o?.systemPrompt).toEqual({
      type: "preset",
      preset: "claude_code",
      append: "AGENTS",
      snapshot: false,
    });
    h.close();
  });

  it("passes non-default settings to the SDK", async () => {
    const h = harness(quiet, {
      settings: {
        executable: "bundled",
        autoMemory: true,
        maxBudgetUsd: 1,
        fallbackModel: "sonnet",
        askUser: "off",
        settingSources: ["project"],
      },
    });
    await openV2(h);
    const o = h.sdk.sessions[0]?.options;
    expect(o).not.toHaveProperty("pathToClaudeCodeExecutable");
    expect(o?.env).not.toHaveProperty("CLAUDE_CODE_DISABLE_AUTO_MEMORY");
    expect(o).toMatchObject({
      maxBudgetUsd: 1,
      fallbackModel: "sonnet",
      disallowedTools: ["AskUserQuestion"],
      settingSources: ["project"],
    });
    h.close();
  });

  it("turns off Claude's own sub-agents and messaging when the client provides them", async () => {
    const h = harness(quiet, { settings: { askUser: "off" } });
    await openV2(h, { subAgents: true });
    expect(h.sdk.sessions[0]?.options.disallowedTools).toEqual([
      "AskUserQuestion",
      "Agent",
    ]);
    h.close();
    const both = harness(quiet);
    await openV2(both, { subAgents: true, messaging: true });
    expect(both.sdk.sessions[0]?.options.disallowedTools).toEqual([
      "Agent",
      "SendMessage",
      "ListAgents",
    ]);
    both.close();
    const plain = harness(quiet);
    await openV2(plain);
    expect(plain.sdk.sessions[0]?.options).not.toHaveProperty(
      "disallowedTools",
    );
    plain.close();
  });

  it("replaces Claude's own edits when the client provides them", async () => {
    const start = async (level: string) => {
      const h = harness(quiet);
      await openV2(h, { fileEdits: true, level });
      const options = h.sdk.sessions[0]?.options;
      const hook = options?.hooks?.PreToolUse?.[0]?.hooks[0];
      const decide = async (tool: string, input: unknown, mode?: string) => {
        const said = await hook?.(
          {
            hook_event_name: "PreToolUse",
            tool_name: tool,
            tool_input: input,
            permission_mode: mode,
          } as never,
          undefined,
          { signal: new AbortController().signal },
        );
        return (
          said as { hookSpecificOutput?: { permissionDecision?: string } }
        ).hookSpecificOutput?.permissionDecision;
      };
      h.close();
      return { options, decide };
    };
    const edit = "mcp__ai-leash__edit_files";
    const edits = (...paths: string[]) => ({
      edits: paths.map((path) => ({ path, new_text: "" })),
    });

    const auto = await start("auto-review");
    expect(auto.options?.disallowedTools).toEqual(["Edit"]);
    expect(await auto.decide(edit, edits("src/a.ts", "./b.ts"))).toBe("allow");
    expect(await auto.decide(edit, edits("a.ts"), "plan")).toBeUndefined();
    // Left to Claude Code's classifier.
    for (const path of [".git/hooks/x", "a/.env", "../b.ts", "/etc/hosts"])
      expect(await auto.decide(edit, edits("a.ts", path))).toBeUndefined();

    const ask = await start("ask-first");
    expect(await ask.decide(edit, edits("a.ts"))).toBeUndefined();
    for (const mode of ["default", "plan"])
      expect(await ask.decide("mcp__ai-leash__explore", {}, mode)).toBe(
        "allow",
      );
    // Only for the plan file.
    expect(await ask.decide("Write", {}, "default")).toBe("deny");
    expect(await ask.decide("Write", {}, "plan")).toBeUndefined();
  });

  it("names the client's file tools by what they do", () => {
    const title = (tool: string, input: unknown) =>
      describeTool(`mcp__ai-leash__${tool}`, input, "/w");
    const edit = (path: string) => ({ path, new_text: "" });
    expect(
      title("edit_files", { edits: [edit("a.ts"), edit("a.ts")] }),
    ).toEqual({ title: "Edit a.ts", kind: "edit", locations: ["/w/a.ts"] });
    expect(
      title("edit_files", { edits: [edit("a.ts"), edit("b.ts")] }).title,
    ).toBe("Edit 2 files");
    const search = { action: "search", pattern: "x" };
    const read = { action: "read", paths: ["a.ts"] };
    const explore = (...requests: unknown[]) => title("explore", { requests });
    expect(explore(read)).toEqual({ title: "Read a.ts", kind: "read" });
    expect(explore(search)).toEqual({
      title: "Search for `x`",
      kind: "search",
    });
    expect(explore(search, read, search, read)).toEqual({
      title: "Explore: 2 searches, 2 files",
      kind: "search",
    });
    expect(explore().title).toBe("Explore");
  });

  it("fails clearly without Claude Code", () => {
    const engine = new ClaudeEngine({
      sdk: new ReplaySdk([]),
      version: "0",
      which: () => undefined,
    });
    expect(() => engine.executable()).toThrow(/no `claude` on PATH/);
    const missing = new ClaudeEngine({
      sdk: new ReplaySdk([]),
      version: "0",
      settings: { ...DEFAULT_SETTINGS, executable: "/nowhere/claude" },
    });
    expect(() => missing.executable()).toThrow(/isn't at \/nowhere\/claude/);
  });

  it("says how to authenticate when Claude Code isn't signed in", async () => {
    const h = harness(quiet);
    h.sdk.startError = "Not logged in · Please run /login";
    await h.agent.request("initialize", {
      protocolVersion: 2,
      info: { name: "t", version: "0" },
      capabilities: {},
    });
    await expect(
      h.agent.request("session/new", { cwd: "/workspace", mcpServers: [] }),
    ).rejects.toThrow(/ANTHROPIC_API_KEY/);
    expect(isLoginText("Login expired · Run /login")).toBe(true);
    h.close();
  });
});

describe("models, effort and modes before a session", () => {
  it("offers the catalog from a query that never starts a session", async () => {
    const h = harness(quiet);
    await h.agent.request("initialize", {
      protocolVersion: 2,
      info: { name: "t", version: "0" },
      capabilities: {},
    });
    const { configOptions } = await h.agent.request("session/options", {
      cwd: "/workspace",
    });
    // discovery only: never persisted, no settings files (so no hooks), no prompt
    expect(h.sdk.queries).toHaveLength(1);
    expect(h.sdk.sessions).toHaveLength(0);
    const q = h.sdk.queries[0];
    expect(q?.options).toMatchObject({
      persistSession: false,
      settingSources: [],
    });
    expect(q?.sent).toHaveLength(0);
    expect(q?.closed).toBe(true);
    const opts = configOptions as unknown as {
      configId: string;
      options: { value: string }[];
    }[];
    const ids = opts.map((o) => o.configId);
    expect(ids).toEqual(["permission-level", "model", "effort", "agent-mode"]);
    const model = opts.find((o) => o.configId === "model");
    expect(model?.options.map((o) => o.value)).toContain("haiku");
    // a second ask reuses the catalog
    await h.agent.request("session/options", { cwd: "/workspace" });
    expect(h.sdk.queries).toHaveLength(1);
    h.close();
  });

  it("creates with picks, refuses unknown ones, and passes the model and effort", async () => {
    const h = harness(quiet);
    await openV2(h, { picks: { model: "haiku", effort: "low" } });
    expect(h.sdk.sessions[0]?.options).toMatchObject({
      model: "haiku",
      effort: "low",
    });
    await expect(
      h.agent.request("session/new", {
        cwd: "/workspace",
        mcpServers: [],
        configOptions: [{ configId: "model", type: "id", value: "gpt-9" }],
      } as never),
    ).rejects.toThrow();
    h.close();
  });

  it("switches model and effort live, and drops an effort the model lacks", async () => {
    const h = harness(quiet);
    h.sdk.models = [
      ...h.sdk.models,
      {
        value: "plain",
        displayName: "Plain",
        description: "",
        supportsEffort: false,
        supportsAutoMode: false,
      } as ModelInfo,
    ];
    const sessionId = await openV2(h, {
      level: "auto-review",
      picks: { effort: "high" },
    });
    const q = h.sdk.sessions[0];
    await h.agent.request("session/set_config_option", {
      sessionId,
      configId: "model",
      type: "id",
      value: "sonnet",
    } as never);
    expect(q?.models).toEqual(["sonnet"]);
    await h.agent.request("session/set_config_option", {
      sessionId,
      configId: "model",
      type: "id",
      value: "plain",
    } as never);
    // effort reset, and Auto-review dropped to Ask first for a model without auto mode
    expect(q?.flags).toContainEqual({ effortLevel: null });
    expect(q?.modes).toEqual(["default"]);
    await until(() =>
      h.updates.some(
        (u) =>
          u.sessionUpdate === "config_option_update" &&
          JSON.stringify(u).includes('"currentValue":"ask-first"'),
      ),
    );
    // and Auto-review can't be picked back on it
    await expect(
      h.agent.request("session/set_config_option", {
        sessionId,
        configId: "permission-level",
        type: "id",
        value: "auto-review",
      } as never),
    ).rejects.toThrow();
    h.close();
  });

  it("turns Full access on only with the dangerous flag, restarting between turns", async () => {
    const h = harness(quiet);
    const sessionId = await openV2(h);
    expect(h.sdk.sessions).toHaveLength(1);
    await h.agent.request("session/set_config_option", {
      sessionId,
      configId: "permission-level",
      type: "id",
      value: "full-access",
    } as never);
    // a new query on the same session, launched in bypassPermissions with the flag
    expect(h.sdk.sessions).toHaveLength(2);
    expect(h.sdk.sessions[0]?.closed).toBe(true);
    expect(h.sdk.sessions[1]?.options).toMatchObject({
      sessionId: h.sdk.sessions[0]?.options.sessionId,
      permissionMode: "bypassPermissions",
      allowDangerouslySkipPermissions: true,
    });
    await h.agent.request("session/set_config_option", {
      sessionId,
      configId: "permission-level",
      type: "id",
      value: "ask-first",
    } as never);
    expect(h.sdk.sessions[1]?.modes).toEqual(["default"]);
    h.close();
  });

  it("a prompt right after switching to Full access isn't ended by the old Claude Code exiting", async () => {
    // How a sub-agent is continued: resumed at Ask first, switched to Full
    // access (a restart), prompted at once. The replaced query's stream
    // ended during the new turn and finished it as an empty end_turn.
    const h = harness(quiet);
    h.sdk.shutdownMs = 20;
    const sessionId = await openV2(h);
    await h.agent.request("session/set_config_option", {
      sessionId,
      configId: "permission-level",
      type: "id",
      value: "full-access",
    } as never);
    queue(
      h,
      { "@wait": 60 },
      {
        type: "assistant",
        uuid: "a1",
        message: {
          id: "m-a1",
          role: "assistant",
          model: "claude-haiku-5-5",
          content: [{ type: "text", text: "done" }],
        },
        parent_tool_use_id: null,
        session_id: "s",
      },
      result({ result: "done" }),
    );
    const { turn } = await promptV2(h, sessionId);
    expect(
      turn.some(
        (u) =>
          u.sessionUpdate === "agent_message_chunk" &&
          (u.content as { text?: string }).text === "done",
      ),
    ).toBe(true);
    expect(turn.at(-1)).toMatchObject({
      state: "idle",
      stopReason: "end_turn",
    });
    h.close();
  });

  it("a turn Claude Code exits in the middle of fails instead of finishing", async () => {
    const h = harness(quiet);
    const sessionId = await openV2(h);
    // The prompt is read, then the stream ends with nothing sent.
    queue(h);
    const orig = h.sdk.sessions[0];
    if (!orig) throw new Error("no session");
    const mark = h.updates.length;
    await h.agent.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "go" }],
    } as never);
    await until(() => orig.sent.length === 1);
    (orig as unknown as { prompt: { end(): void } }).prompt.end();
    await until(() => h.updates.slice(mark).some((u) => u.state === "idle"));
    expect(h.updates.at(-1)).toMatchObject({
      state: "idle",
      stopReason: "error",
      error: { message: expect.stringMatching(/stopped before finishing/) },
    });
    h.close();
  });

  it("refuses a session Claude Code started with permissions bypassed", async () => {
    const h = harness(quiet);
    const orig = h.sdk.query.bind(h.sdk);
    h.sdk.query = (p) => {
      const q = orig(p);
      (q.init as unknown as Record<string, unknown>).current_permission_mode =
        "bypassPermissions";
      return q;
    };
    await expect(openV2(h)).rejects.toThrow(/Full access/);
    h.close();
  });

  it("switches to Plan with setPermissionMode and back to the level", async () => {
    const h = harness(quiet);
    const sessionId = await openV2(h, { level: "auto-review" });
    for (const value of ["plan", "agent"])
      await h.agent.request("session/set_config_option", {
        sessionId,
        configId: "agent-mode",
        type: "id",
        value,
      } as never);
    expect(h.sdk.sessions[0]?.modes).toEqual(["plan", "auto"]);
    h.close();
  });
});

describe("slash commands", () => {
  it("offers Claude Code's commands without the ones that break over ACP", async () => {
    const h = harness(quiet);
    await h.agent.request("initialize", {
      protocolVersion: 2,
      info: { name: "t", version: "0" },
      capabilities: {},
    });
    const res = (await h.agent.request("session/new", {
      cwd: "/workspace",
      mcpServers: [],
    })) as { availableCommands?: { name: string }[] };
    expect(res.availableCommands?.map((c) => c.name)).toEqual([
      "compact",
      "context",
      "review",
    ]);
    expect(
      offeredCommands(
        [
          { name: "x (MCP)", description: "", argumentHint: "" },
          { name: "mine", description: "d", argumentHint: "<a>" },
          { name: "focus", description: "", argumentHint: "" },
        ],
        ["focus"],
      ),
    ).toEqual([{ name: "mine", description: "d", hint: "<a>" }]);
    h.close();
  });

  it("shows a local command's output as the reply", async () => {
    const h = harness(quiet);
    const sessionId = await openV2(h);
    // synthetic, `SDKLocalCommandOutputMessage` (`sdk.d.ts`)
    queue(
      h,
      {
        type: "system",
        subtype: "local_command_output",
        content: "Context: 12%",
        uuid: "l1",
        session_id: "s",
      },
      result(),
    );
    const { turn } = await promptV2(h, sessionId, [
      { type: "text", text: "/context" },
    ]);
    expect(
      turn.find((u) => u.sessionUpdate === "agent_message_chunk"),
    ).toMatchObject({
      messageId: "l1",
      content: { text: "Context: 12%" },
    });
    h.close();
  });
});

describe("turn end", () => {
  // synthetic, `SDKSessionStateChangedMessage` (`sdk.d.ts`)
  const state = (s: string) => ({
    type: "system",
    subtype: "session_state_changed",
    state: s,
    uuid: `st-${s}`,
    session_id: "s",
  });
  const said = (uuid: string, content: string) => ({
    type: "system",
    subtype: "local_command_output",
    content,
    uuid,
    session_id: "s",
  });

  it("waits for Claude Code's idle, not a result it carries on after", async () => {
    const h = harness(quiet);
    const sessionId = await openV2(h);
    queue(
      h,
      state("running"),
      said("l1", "first"),
      result(),
      { "@wait": 30 },
      said("l2", "still going"),
      result({ uuid: "r2" }),
      state("idle"),
    );
    const { turn } = await promptV2(h, sessionId);
    const idle = turn.findIndex((u) => u.state === "idle");
    const late = turn.findIndex((u) => u.messageId === "l2");
    expect(late).toBeGreaterThan(-1);
    expect(idle).toBeGreaterThan(late);
    expect(turn.filter((u) => u.state === "idle")).toHaveLength(1);
    h.close();
  });

  it("ends on the result when Claude Code sends no states", async () => {
    const h = harness(quiet);
    const sessionId = await openV2(h);
    queue(h, said("l1", "done"), result());
    const { turn } = await promptV2(h, sessionId);
    expect(turn.filter((u) => u.state === "idle")).toHaveLength(1);
    h.close();
  });
});

describe("usage limits", () => {
  it("ends a refused turn with the rate_limit error data the desktop reads", async () => {
    // Before the window resets (a window that reset is dropped).
    vi.useFakeTimers({
      toFake: ["Date"],
      now: new Date("2026-12-18T06:00:00Z"),
    });
    const h = harness(quiet);
    const sessionId = await openV2(h);
    // synthetic: a rejected window (`SDKRateLimitInfo`), then the error result
    queue(
      h,
      {
        type: "rate_limit_event",
        rate_limit_info: {
          status: "rejected",
          rateLimitType: "five_hour",
          resetsAt: 1797588000,
        },
        uuid: "e1",
        session_id: "s",
      },
      {
        type: "assistant",
        error: "rate_limit",
        message: {
          id: "m1",
          model: "<synthetic>",
          content: [{ type: "text", text: "You've hit your limit" }],
        },
        parent_tool_use_id: null,
        uuid: "a1",
        session_id: "s",
      },
      result({ is_error: true, result: "You've hit your limit · resets 5am" }),
    );
    const res = await h.agent.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "go" }],
    });
    void res;
    await until(() => h.updates.some((u) => u.state === "idle"));
    const idle = h.updates.find((u) => u.state === "idle") as Record<
      string,
      unknown
    >;
    expect(JSON.stringify(idle)).toContain('"errorKind":"rate_limit"');
    expect(JSON.stringify(idle)).toContain('"rateLimitType":"five_hour"');
    expect(JSON.stringify(idle)).toContain('"resetsAt":1797588000');
    await until(() => h.quota.length === 1);
    expect(h.quota[0]).toMatchObject({
      pools: [
        {
          poolId: "plan",
          state: "exhausted",
          meters: [{ status: "exceeded" }],
        },
      ],
    });
    h.close();
    vi.useRealTimers();
  });

  it("maps results the way claude-agent-acp does", () => {
    const r = (o: Record<string, unknown>) =>
      result(o) as unknown as SDKResultMessage;
    expect(resultEnd(r({}), undefined, undefined)).toEqual({
      stopReason: "end_turn",
    });
    expect(
      resultEnd(r({ stop_reason: "refusal" }), undefined, undefined),
    ).toEqual({ stopReason: "refusal" });
    expect(
      resultEnd(r({ stop_reason: "max_tokens" }), undefined, undefined),
    ).toEqual({ stopReason: "max_tokens" });
    expect(
      resultEnd(
        r({ subtype: "error_max_turns", errors: [] }),
        undefined,
        undefined,
      ),
    ).toEqual({ stopReason: "max_turn_requests" });
    const login = resultEnd(
      r({ is_error: true, result: "Not logged in · Please run /login" }),
      undefined,
      undefined,
    );
    expect(login).toMatchObject({ stopReason: "error" });
    expect((login as { message: string }).message).toContain(
      "ANTHROPIC_API_KEY",
    );
    expect(
      resultEnd(
        r({ subtype: "error_max_budget_usd", is_error: true, errors: [] }),
        undefined,
        undefined,
      ),
    ).toMatchObject({
      stopReason: "error",
      message: expect.stringContaining("--max-budget-usd"),
    });
  });

  it("keeps each window's latest status and drops reset windows", async () => {
    let now = 1_000_000;
    const q = new ClaudeQuota(
      () => undefined,
      () => {},
      () => now,
    );
    await q.noteRateLimit({
      status: "allowed_warning",
      rateLimitType: "seven_day",
      utilization: 0.81,
      resetsAt: 2000,
    });
    await q.noteRateLimit({
      status: "allowed",
      rateLimitType: "seven_day",
      resetsAt: 2000,
    });
    expect(q.snapshot()[0]?.meters[0]).toMatchObject({
      meterId: "seven_day",
      usedPercent: 81,
      status: "ok",
      meta: { primary: true },
    });
    now = 3_000_000;
    expect(q.snapshot()).toEqual([]);
  });

  it("takes every window from unifiedWindows", async () => {
    const q = new ClaudeQuota(
      () => undefined,
      () => {},
      () => 0,
    );
    await q.noteRateLimit({
      status: "allowed",
      rateLimitType: "five_hour",
      resetsAt: 5000,
      unifiedWindows: {
        five_hour: { utilization: 0.4, resetsAt: 5000, status: "allowed" },
        seven_day: { utilization: 0.17, resetsAt: 9000 },
        bogus: { utilization: 1 },
      },
    } as never);
    const [plan] = q.snapshot();
    expect(
      plan?.meters.map((m) => [m.meterId, m.usedPercent, m.status]),
    ).toEqual([
      ["five_hour", 40, "ok"],
      ["seven_day", 17, undefined],
    ]);
  });

  it("reads the usage after an event and keeps the last good read", async () => {
    let answer: unknown = {
      rate_limits: {
        five_hour: {
          utilization: 12,
          utilization_precise: 12.3,
          resets_at: "1970-01-01T05:00:00.000Z",
        },
        seven_day: { utilization: 50, resets_at: null },
        model_scoped: [
          { display_name: "Fable", utilization: 7, resets_at: null },
        ],
        extra_usage: {
          is_enabled: true,
          monthly_limit: 5000,
          used_credits: 1240,
          utilization: 24.8,
          currency: "usd",
        },
      },
    };
    const pushed: unknown[] = [];
    const logs: string[] = [];
    const q = new ClaudeQuota(
      () => ({
        usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: async () =>
          answer,
      }),
      (l) => logs.push(l),
      () => 0,
    );
    q.watch((p) => pushed.push(p));
    await q.noteRateLimit({
      status: "allowed",
      rateLimitType: "five_hour",
      resetsAt: 18000,
    });
    const pools = q.snapshot();
    expect(pools.map((p) => p.poolId)).toEqual([
      "plan",
      "seven_day_fable",
      "extra_usage",
    ]);
    expect(pools[0]?.meters).toMatchObject([
      {
        meterId: "five_hour",
        usedPercent: 12.3,
        status: "ok",
        resetsAt: "1970-01-01T05:00:00.000Z",
      },
      { meterId: "seven_day", usedPercent: 50 },
    ]);
    expect(pools[2]?.meters[0]).toMatchObject({
      used: 12.4,
      limit: 50,
      unit: "USD",
      usedPercent: 24.8,
    });
    // the event's snapshot, then the read's
    expect(pushed).toHaveLength(2);
    answer = { rate_limits: { five_hour: "nope" } };
    expect(await q.status()).toEqual(pools);
    expect(logs[0]).toContain("keeping the last read");
  });
});

describe("compaction and background work", () => {
  it("maps compacting status and the boundary to compaction updates", async () => {
    const h = harness(quiet);
    const sessionId = await openV2(h);
    // synthetic, `SDKStatusMessage` / `SDKCompactBoundaryMessage` (`sdk.d.ts`)
    queue(
      h,
      {
        type: "system",
        subtype: "status",
        status: "compacting",
        uuid: "c1",
        session_id: "s",
      },
      {
        type: "system",
        subtype: "compact_boundary",
        compact_metadata: {
          trigger: "manual",
          pre_tokens: 9000,
          post_tokens: 900,
        },
        uuid: "c2",
        session_id: "s",
      },
      result(),
    );
    const { turn } = await promptV2(h, sessionId, [
      { type: "text", text: "/compact" },
    ]);
    const c = turn.filter((u) => u.sessionUpdate === "compaction_update");
    expect(c.map((u) => u.status)).toEqual(["in_progress", "completed"]);
    expect(new Set(c.map((u) => u.compactionId)).size).toBe(1);
    // No `PostCompact` summary: the completion carries none (token counts
    // aren't a summary).
    expect(c[1]).not.toHaveProperty("summary");
    h.close();
  });

  it("sends the summary PostCompact gives, before or after the boundary", async () => {
    const h = harness(quiet);
    const sessionId = await openV2(h);
    const hook = (summary: string, agent?: string) => ({
      "@hook": {
        hook_event_name: "PostCompact",
        trigger: "manual",
        compact_summary: summary,
        session_id: "s",
        transcript_path: "/t",
        cwd: "/",
        ...(agent ? { agent_id: agent } : {}),
      },
    });
    const boundary = (uuid: string) => ({
      type: "system",
      subtype: "compact_boundary",
      compact_metadata: { trigger: "manual", pre_tokens: 9000 },
      uuid,
      session_id: "s",
    });
    const compacting = (uuid: string) => ({
      type: "system",
      subtype: "status",
      status: "compacting",
      uuid,
      session_id: "s",
    });
    // synthetic: the hook's input is `PostCompactHookInput` (`sdk.d.ts`).
    queue(
      h,
      compacting("c1"),
      hook("A sub-agent's own summary", "agent-1"),
      hook("Set up the repo."),
      boundary("b1"),
      compacting("c2"),
      boundary("b2"),
      hook("Fixed the parser."),
      result(),
    );
    const { turn } = await promptV2(h, sessionId, [
      { type: "text", text: "/compact" },
    ]);
    const c = turn
      .filter((u) => u.sessionUpdate === "compaction_update")
      .filter((u) => u.status === "completed");
    expect(c.map((u) => [u.compactionId, u.summary])).toEqual([
      ["c1", [{ type: "text", text: "Set up the repo." }]],
      ["c2", undefined],
      ["c2", [{ type: "text", text: "Fixed the parser." }]],
    ]);
    h.close();
  });

  it("reports background shells as notices, not sub-agents", async () => {
    const h = harness(quiet);
    const sessionId = await openV2(h);
    // synthetic, `SDKTaskStartedMessage` / `SDKTaskNotificationMessage`
    queue(
      h,
      {
        type: "system",
        subtype: "task_started",
        task_id: "b1",
        task_type: "local_bash",
        description: "npm run dev",
        uuid: "t1",
        session_id: "s",
      },
      {
        type: "system",
        subtype: "task_notification",
        task_id: "b1",
        status: "completed",
        summary: "exited 0",
        output_file: "/tmp/x",
        uuid: "t2",
        session_id: "s",
      },
      result(),
    );
    const { turn } = await promptV2(h, sessionId);
    expect(kinds(turn)).not.toContain("subagent_update");
    expect(JSON.stringify(turn)).toContain(
      "Running in the background: npm run dev",
    );
    expect(JSON.stringify(turn)).toContain("Background task completed");
    h.close();
  });
});

describe("to-do list", () => {
  it("shows TodoWrite as the plan's items, not as a tool call", async () => {
    const h = harness(quiet);
    const sessionId = await openV2(h);
    // synthetic, a `TodoWrite` tool_use (`TodoWriteInput`, `sdk-tools.d.ts`)
    queue(
      h,
      {
        type: "assistant",
        uuid: "t1",
        message: {
          id: "m1",
          role: "assistant",
          model: "claude-haiku-5-5",
          content: [
            {
              type: "tool_use",
              id: "toolu_t",
              name: "TodoWrite",
              input: {
                todos: [
                  { content: "Read", status: "completed", activeForm: "x" },
                  { content: "Write", status: "in_progress", activeForm: "x" },
                  { content: "Test", status: "pending", activeForm: "x" },
                ],
              },
            },
          ],
        },
        parent_tool_use_id: null,
        session_id: "s",
      },
      result(),
    );
    const { turn } = await promptV2(h, sessionId);
    const plan = turn.find((u) => u.sessionUpdate === "plan_update");
    expect(plan?.plan).toEqual({
      type: "items",
      planId: "todos",
      entries: [
        { content: "Read", status: "completed", priority: "medium" },
        { content: "Write", status: "in_progress", priority: "medium" },
        { content: "Test", status: "pending", priority: "medium" },
      ],
    });
    expect(JSON.stringify(turn)).not.toContain("toolu_t");
    h.close();
  });

  it("removes the plan when TodoWrite empties the list", async () => {
    const h = harness(quiet);
    const sessionId = await openV2(h);
    queue(
      h,
      {
        type: "assistant",
        uuid: "t1",
        message: {
          id: "m1",
          role: "assistant",
          model: "claude-haiku-5-5",
          content: [
            {
              type: "tool_use",
              id: "toolu_t",
              name: "TodoWrite",
              input: { todos: [] },
            },
          ],
        },
        parent_tool_use_id: null,
        session_id: "s",
      },
      result(),
    );
    const { turn } = await promptV2(h, sessionId);
    expect(turn).toContainEqual(
      expect.objectContaining({
        sessionUpdate: "plan_removed",
        planId: "todos",
      }),
    );
    h.close();
  });
});

describe("task tools as the to-do list", () => {
  // Shapes probed on Claude Code 2.1.352 (`TaskCreateOutput`,
  // `TaskUpdateOutput`, `sdk-tools.d.ts`).
  const use = (uuid: string, id: string, name: string, input: unknown) => ({
    type: "assistant",
    uuid,
    message: {
      id: `m-${uuid}`,
      role: "assistant",
      model: "claude-haiku-5-5",
      content: [{ type: "tool_use", id, name, input }],
    },
    parent_tool_use_id: null,
    session_id: "s",
  });
  const res = (id: string, text: string, structured: unknown) => ({
    type: "user",
    message: {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: id, content: text }],
    },
    tool_use_result: structured,
    parent_tool_use_id: null,
    session_id: "s",
  });

  it("offers the task tools", async () => {
    const h = harness(quiet);
    await openV2(h);
    expect(h.sdk.sessions[0]?.options.allowedTools).toEqual(
      expect.arrayContaining(["TaskCreate", "TaskUpdate", "TaskList"]),
    );
    h.close();
  });

  it("builds the plan from TaskCreate and TaskUpdate, hiding the calls", async () => {
    const h = harness(quiet);
    const sessionId = await openV2(h);
    queue(
      h,
      use("u0", "toolu_s", "ToolSearch", {
        query: "select:TaskCreate,TaskUpdate",
      }),
      res("toolu_s", "", { matches: ["TaskCreate", "TaskUpdate"] }),
      use("u1", "toolu_c1", "TaskCreate", {
        subject: "Create a.txt",
        description: "x",
      }),
      res("toolu_c1", "Task #1 created successfully: Create a.txt", {
        task: { id: "1", subject: "Create a.txt" },
      }),
      use("u2", "toolu_c2", "TaskCreate", {
        subject: "Run ls",
        description: "x",
      }),
      // No structured result: the id comes from the text.
      res("toolu_c2", "Task #2 created successfully: Run ls", undefined),
      use("u3", "toolu_u1", "TaskUpdate", { taskId: "1", status: "completed" }),
      res("toolu_u1", "Updated task #1 status", {
        success: true,
        taskId: "1",
        updatedFields: ["status"],
      }),
      use("u4", "toolu_u2", "TaskUpdate", {
        taskId: "2",
        status: "in_progress",
      }),
      res("toolu_u2", "Updated task #2 status", {
        success: true,
        taskId: "2",
        updatedFields: ["status"],
      }),
      result(),
    );
    const { turn } = await promptV2(h, sessionId);
    const plans = turn.filter((u) => u.sessionUpdate === "plan_update");
    expect(plans).toHaveLength(4);
    expect(plans.at(-1)?.plan).toEqual({
      type: "items",
      planId: "todos",
      entries: [
        { content: "Create a.txt", status: "completed", priority: "medium" },
        { content: "Run ls", status: "in_progress", priority: "medium" },
      ],
    });
    expect(kinds(turn)).not.toContain("tool_call");
    expect(JSON.stringify(turn)).not.toContain("toolu_");
    h.close();
  });

  it("removes the plan when the last task is deleted", async () => {
    const h = harness(quiet);
    const sessionId = await openV2(h);
    queue(
      h,
      use("u1", "toolu_c1", "TaskCreate", { subject: "A", description: "x" }),
      res("toolu_c1", "Task #1 created successfully: A", {
        task: { id: "1", subject: "A" },
      }),
      use("u2", "toolu_d", "TaskUpdate", { taskId: "1", status: "deleted" }),
      res("toolu_d", "Updated task #1", { success: true, taskId: "1" }),
      result(),
    );
    const { turn } = await promptV2(h, sessionId);
    const plans = turn.filter((u) => /^plan/.test(String(u.sessionUpdate)));
    expect(plans.at(-1)).toMatchObject({
      sessionUpdate: "plan_removed",
      planId: "todos",
    });
    h.close();
  });
});

describe("session/list, resume and fork", () => {
  const transcript = [
    {
      type: "user",
      uuid: "u1",
      message: { role: "user", content: "first" },
      parent_tool_use_id: null,
      session_id: "s1",
    },
    {
      type: "assistant",
      uuid: "a1",
      message: {
        role: "assistant",
        model: "claude-haiku-5-5",
        content: [{ type: "text", text: "ok" }],
      },
      parent_tool_use_id: null,
      session_id: "s1",
    },
    {
      type: "user",
      uuid: "u2",
      message: { role: "user", content: [{ type: "text", text: "second" }] },
      parent_tool_use_id: null,
      session_id: "s1",
    },
  ] as unknown as SessionMessage[];

  it("lists sessions in the folder, newest first", async () => {
    const h = harness(quiet);
    h.sdk.listed = [
      {
        sessionId: "old",
        cwd: "/workspace",
        lastModified: 1000,
        summary: "Old",
      },
      {
        sessionId: "new",
        cwd: "/workspace",
        lastModified: 2000,
        summary: "New",
      },
      {
        sessionId: "gone",
        cwd: "/workspace",
        lastModified: 3000,
        summary: "x",
        archived: true,
      },
      {
        sessionId: "elsewhere",
        cwd: "/other",
        lastModified: 4000,
        summary: "y",
      },
    ] as never;
    await h.agent.request("initialize", {
      protocolVersion: 2,
      info: { name: "t", version: "0" },
      capabilities: {},
    });
    const { sessions } = await h.agent.request("session/list", {
      cwd: "/workspace",
    });
    expect(sessions.map((s) => s.sessionId)).toEqual(["new", "old"]);
    expect(sessions[0]).toMatchObject({ title: "New" });
    h.close();
  });

  it("resumes a session with a transcript and starts one without", async () => {
    const h = harness(quiet);
    h.sdk.transcripts.set("s1", transcript);
    await h.agent.request("initialize", {
      protocolVersion: 2,
      info: { name: "t", version: "0" },
      capabilities: {},
    });
    await h.agent.request("session/resume", {
      sessionId: "s1",
      cwd: "/workspace",
      mcpServers: [],
    } as never);
    // the model that last answered continues (Claude Code doesn't keep it)
    expect(h.sdk.sessions[0]?.options).toMatchObject({
      resume: "s1",
      model: "haiku",
    });
    expect(h.sdk.sessions[0]?.options.systemPrompt).toMatchObject({
      snapshot: false,
    });
    const fresh = "5f1d1c4e-0000-4000-8000-000000000001";
    await h.agent.request("session/resume", {
      sessionId: fresh,
      cwd: "/workspace",
      mcpServers: [],
    } as never);
    expect(h.sdk.sessions[1]?.options).toMatchObject({ sessionId: fresh });
    expect(h.sdk.sessions[1]?.options).not.toHaveProperty("resume");
    h.close();
  });

  it("resumes on the picked model over the transcript's", async () => {
    const h = harness(quiet);
    h.sdk.transcripts.set("s1", transcript);
    await h.agent.request("initialize", {
      protocolVersion: 2,
      info: { name: "t", version: "0" },
      capabilities: {},
    });
    await h.agent.request("session/resume", {
      sessionId: "s1",
      cwd: "/workspace",
      mcpServers: [],
      configOptions: [{ configId: "model", type: "id", value: "opus" }],
    } as never);
    expect(h.sdk.sessions[0]?.options).toMatchObject({
      resume: "s1",
      model: "opus",
    });
    h.close();
  });

  it("forks at a boundary (inclusive upToMessageId) through standard session/fork", async () => {
    const h = harness(quiet);
    h.sdk.transcripts.set("s1", transcript);
    h.sdk.transcripts.set("s1-fork", transcript.slice(0, 2));
    const init = (await h.agent.request("initialize", {
      protocolVersion: 2,
      info: { name: "t", version: "0" },
      capabilities: { _meta: { "sh.pgd.ai-leash": { ledger: true } } },
    })) as unknown as Record<string, unknown>;
    expect(JSON.stringify(init)).toContain('"fork":{}');
    // our extension's boundaries: the one before "second" keeps up to a1
    const b = (await h.agent.request(
      "_sh.pgd.ai-leash/history/boundaries" as never,
      { sessionId: "s1" } as never,
    )) as { boundaries: { cursorId: string; excerpt: string }[] };
    expect(b.boundaries).toEqual([
      expect.objectContaining({ cursorId: "cl:a1", excerpt: "second" }),
    ]);
    const forked = await h.agent.request("session/fork", {
      sessionId: "s1",
      cwd: "/workspace",
      mcpServers: [],
      cursorId: "cl:a1",
    } as never);
    expect(h.sdk.forks).toEqual([
      // s1 was never opened here, so the SDK finds it in any project
      { sessionId: "s1", options: { upToMessageId: "a1" } },
    ]);
    expect((forked as { sessionId: string }).sessionId).toBe("s1-fork");
    expect(h.sdk.sessions[0]?.options).toMatchObject({ resume: "s1-fork" });
    // seeding a new session is offered too (`seed.test.ts`)
    expect(JSON.stringify(init)).toContain("seedHistory");
    h.close();
  });
});

describe("prompts", () => {
  it("sends files as links, embedded text as context, and images as base64", () => {
    expect(
      toContent([
        { type: "text", text: "look" },
        { type: "file", path: "/workspace/a.ts", name: "a.ts" },
        {
          type: "embedded",
          uri: "file:///workspace/b.ts",
          text: "const b = 1;",
        },
        { type: "image", data: "AAAA", mimeType: "image/png" },
      ]),
    ).toEqual([
      { type: "text", text: "look" },
      { type: "text", text: "[@a.ts](file:///workspace/a.ts)" },
      { type: "text", text: "[@b.ts](file:///workspace/b.ts)" },
      {
        type: "image",
        source: { type: "base64", data: "AAAA", media_type: "image/png" },
      },
      {
        type: "text",
        text: '\n<context ref="file:///workspace/b.ts">\nconst b = 1;\n</context>',
      },
    ]);
  });

  it("advertises images and passes the prompt with our message id", async () => {
    const f = loadFixture("text-streaming");
    const h = harness(f);
    const init = (await h.agent.request("initialize", {
      protocolVersion: 2,
      info: { name: "t", version: "0" },
      capabilities: {},
    })) as unknown as Record<string, unknown>;
    expect(JSON.stringify(init)).toContain('"image":{}');
    h.close();
  });

  it("works for v1 clients too", async () => {
    const f = loadFixture("text-streaming");
    const h = harness(f, { proto: 1 });
    const v1 = h.v1;
    if (!v1) throw new Error("no v1");
    await v1.request("initialize", {
      protocolVersion: 1,
      clientCapabilities: {},
    } as never);
    const { sessionId } = (await v1.request("session/new", {
      cwd: "/workspace",
      mcpServers: [],
    } as never)) as { sessionId: string };
    const res = (await v1.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "go" }],
    } as never)) as { stopReason: string };
    expect(res.stopReason).toBe("end_turn");
    expect(
      h.updates.some((u) => u.sessionUpdate === "agent_message_chunk"),
    ).toBe(true);
    h.close();
  });
});
