import { describe, expect, it } from "vitest";
import {
  type CommandInfo,
  type CommandResult,
  codeBlock,
  commandOf,
  EXCLUDED_COMMANDS,
  offeredCommands,
  replyText,
  stripAnsi,
} from "../src/commands.js";
import {
  type Harness,
  harness,
  loadCommands,
  loadFixture,
  messages,
  promptV2,
  type Update,
  until,
} from "./replay.js";

/**
 * Copilot's slash commands, from the recorded `rpc.commands.list` and
 * `rpc.commands.invoke` results (`fixtures/commands.json`, from
 * `playground/sdk-probes/runs/copilot-42-commands-*`, scrubbed). Result
 * kinds no harmless command returned (`add-timeline-entry`, `show-dialog`,
 * `set-model`, `set-plan-model`) are synthetic, in the SDK's typed shapes.
 */

const recorded = loadCommands();

async function open(
  h: Harness,
  results: Record<string, CommandResult | { "@error": string }> = {},
) {
  h.client.commands = recorded.commands;
  h.client.commandResults = { ...recorded.results, ...results };
  await h.agent.request("initialize", {
    protocolVersion: 2,
    info: { name: "t", version: "0" },
    capabilities: {},
  });
  const res = (await h.agent.request("session/new", {
    cwd: "/workspace",
  })) as { sessionId: string; availableCommands?: { name: string }[] };
  return res;
}

const notices = (turn: Update[]) =>
  turn.filter((u) => u.sessionUpdate === "notice");
const reply = (turn: Update[]) => [...messages(turn).values()].join("");

describe("offered commands", () => {
  it("offers Copilot's commands without the excluded ones", async () => {
    const h = harness(loadFixture("text-streaming"));
    const res = await open(h);
    const names = res.availableCommands?.map((c) => c.name) ?? [];
    expect(recorded.commands).toHaveLength(34);
    expect(names).toEqual([
      "compact",
      "blame",
      "chronicle",
      "context",
      "env",
      "fleet",
      "index",
      "init",
      "list-dirs",
      "mcp",
      "plan",
      "plugin",
      "research",
      "review",
      "rubber-duck",
      "sandbox",
      "security-review",
      "session",
      "share",
      "skills",
      "usage",
    ]);
    for (const name of EXCLUDED_COMMANDS.keys())
      expect(names).not.toContain(name);
    // every exclusion names a command Copilot has
    const all = recorded.commands.map((c) => c.name);
    for (const name of EXCLUDED_COMMANDS.keys()) expect(all).toContain(name);
    h.close();
  });

  it("keeps the input hint and drops names ACP can't hold", () => {
    const c = (name: string, extra: Partial<CommandInfo> = {}) =>
      ({
        name,
        description: name,
        kind: "builtin",
        allowDuringAgentExecution: true,
        ...extra,
      }) as CommandInfo;
    expect(
      offeredCommands([
        c("a b"),
        c("ok", { input: { hint: "<x>" } }),
        c("ok"),
        c("loop", { aliases: ["every"] }),
      ]).map((x) => x.name),
    ).toEqual(["ok"]);
  });

  it("re-reads the list when Copilot says it changed", async () => {
    const h = harness(loadFixture("text-streaming"));
    await open(h);
    const extra = {
      name: "deploy",
      description: "Deploy",
      kind: "client",
      allowDuringAgentExecution: false,
    } as CommandInfo;
    h.client.commands = [...recorded.commands, extra];
    h.client.sessions[0]?.event({
      type: "commands.changed",
      data: { commands: [{ name: "deploy" }] },
      ephemeral: true,
    });
    await until(() =>
      h.updates.some((u) => u.sessionUpdate === "available_commands_update"),
    );
    const u = h.updates.find(
      (u) => u.sessionUpdate === "available_commands_update",
    );
    expect(
      ((u?.availableCommands ?? []) as { name: string }[]).map((c) => c.name),
    ).toContain("deploy");
    h.close();
  });
});

describe("commandOf", () => {
  const offered = offeredCommands(recorded.commands);
  const text = (t: string) => [{ type: "text" as const, text: t }];

  it("matches an offered command by name or alias, any case", () => {
    expect(commandOf(text("/Session info"), offered)).toMatchObject({
      command: { name: "session" },
      input: "info",
    });
    expect(commandOf(text("/sessions"), offered)?.command.name).toBe("session");
    expect(commandOf(text("/plan add a\nsecond line"), offered)?.input).toBe(
      "add a\nsecond line",
    );
  });

  it("leaves excluded, unknown and non-command prompts to the model", () => {
    expect(commandOf(text("/yolo"), offered)).toBeUndefined();
    expect(commandOf(text("/memory on"), offered)).toBeUndefined();
    expect(commandOf(text("/nope"), offered)).toBeUndefined();
    expect(commandOf(text("explain /usage"), offered)).toBeUndefined();
    expect(
      commandOf(
        [...text("/usage"), { type: "file", path: "/workspace/a.ts" }],
        offered,
      ),
    ).toBeUndefined();
  });
});

describe("running a command", () => {
  it("shows a text result as the reply, terminal text in a code block", async () => {
    const h = harness(loadFixture("text-streaming"));
    const { sessionId } = await open(h);
    const { turn } = await promptV2(h, sessionId, "/session info");
    expect(h.client.sessions[0]?.invoked).toEqual([
      { name: "session", input: "info" },
    ]);
    // nothing went to the model
    expect(h.client.sessions[0]?.sent).toEqual([]);
    expect(turn.at(-1)).toMatchObject({
      state: "idle",
      stopReason: "end_turn",
    });
    expect(reply(turn)).toBe(
      "```\nSession Info\n\nID: copilot-session-1\nWorking directory: /workspace\nRepository: owner/repo\nBranch: master\nCheckpoints: 0\n```",
    );
    h.close();
  });

  it("shows a Markdown result as it is", async () => {
    const h = harness(loadFixture("text-streaming"));
    const { sessionId } = await open(h);
    const { turn } = await promptV2(h, sessionId, "/env");
    expect(reply(turn)).toMatch(/^\*\*Custom Instructions\*\*/);
    h.close();
  });

  it("sends an agent prompt as a turn, showing what the user asked", async () => {
    const h = harness(loadFixture("text-streaming"));
    const { sessionId } = await open(h);
    const { turn } = await promptV2(h, sessionId, "/review");
    const s = h.client.sessions[0];
    expect(s?.sent).toEqual([
      {
        prompt:
          'The user has requested a code review via the /review command. Use the task tool with agent_type: "code-review" to perform a code review.',
        displayPrompt: "Review: my code changes",
      },
    ]);
    expect(reply(turn)).not.toBe("");
    h.close();
  });

  it("switches to the mode an agent prompt asks for", async () => {
    const h = harness(loadFixture("text-streaming"));
    const { sessionId } = await open(h);
    const { turn } = await promptV2(h, sessionId, "/plan say hi");
    const s = h.client.sessions[0];
    expect(s?.agentModes).toEqual(["plan"]);
    expect(s?.sent[0]).toMatchObject({ displayPrompt: "say hi" });
    expect(
      h.updates.some(
        (u) =>
          u.sessionUpdate === "config_option_update" &&
          (
            u.configOptions as { configId: string; currentValue: string }[]
          ).some(
            (o) => o.configId === "agent-mode" && o.currentValue === "plan",
          ),
      ),
    ).toBe(true);
    expect(turn.at(-1)).toMatchObject({ state: "idle" });
    h.close();
  });

  it("lists a parent command's choices as commands to send", async () => {
    const h = harness(loadFixture("text-streaming"));
    const { sessionId } = await open(h);
    const { turn } = await promptV2(h, sessionId, "/chronicle");
    const text = reply(turn);
    expect(text).toMatch(/^Chronicle: pick one by sending it as a command\./);
    expect(text).toContain(
      "Insights:\n- `/chronicle standup`: Get a report on your work from the last day",
    );
    h.close();
  });

  it("says so when a command finishes with nothing to show", async () => {
    const h = harness(loadFixture("text-streaming"));
    const { sessionId } = await open(h, {
      compact: { kind: "completed" },
    });
    const { turn } = await promptV2(h, sessionId, "/compact");
    expect(notices(turn).map((n) => n.title)).toEqual(["/compact done"]);
    h.close();
  });

  it("says in a notice what needs Copilot's own interface", async () => {
    const h = harness(loadFixture("text-streaming"));
    const { sessionId } = await open(h, {
      sandbox: { kind: "show-dialog", dialog: { kind: "model-picker" } },
      init: {
        kind: "add-timeline-entry",
        entry: {
          type: "warning",
          text: "Sign in again to continue",
          remediation: "sign_in",
        },
        prefillInput: "/init suppress",
      },
    });
    const a = await promptV2(h, sessionId, "/sandbox");
    expect(notices(a.turn)).toMatchObject([
      {
        severity: "warning",
        title:
          "/sandbox opens Copilot's model-picker dialog, which AI Leash doesn't have",
        description: "Pick the model in the thread bar instead.",
      },
    ]);
    const b = await promptV2(h, sessionId, "/init");
    expect(notices(b.turn)).toMatchObject([
      {
        severity: "warning",
        title: "Sign in again to continue",
        description:
          "What to do: sign in\n\nCopilot suggests sending: /init suppress",
      },
    ]);
    h.close();
  });

  it("applies a model a command picked, through the model option", async () => {
    const h = harness(loadFixture("text-streaming"));
    const { sessionId } = await open(h, {
      fleet: {
        kind: "set-model",
        model: "claude-haiku-4.5",
        warning: "Fleet works best with a fast model",
      },
      research: {
        kind: "set-plan-model",
        planModel: "claude-sonnet-5.5",
        message: "Plan mode will use Claude Sonnet 5.5",
      },
    });
    const a = await promptV2(h, sessionId, "/fleet");
    expect(h.client.sessions[0]?.modelCalls.at(-1)).toMatchObject({
      model: "claude-haiku-4.5",
    });
    expect(notices(a.turn)).toMatchObject([
      {
        severity: "warning",
        title: "Model set to Claude Haiku 4.5",
        description: "Fleet works best with a fast model",
      },
    ]);
    const b = await promptV2(h, sessionId, "/research");
    expect(reply(b.turn)).toBe("Plan mode will use Claude Sonnet 5.5");
    h.close();
  });

  it("fails the turn with Copilot's error", async () => {
    const h = harness(loadFixture("text-streaming"));
    const { sessionId } = await open(h, {
      usage: { "@error": "Usage is unavailable" },
    });
    const mark = h.updates.length;
    await expect(
      h.agent.request("session/prompt", {
        sessionId,
        prompt: [{ type: "text", text: "/usage" }],
      }),
    ).rejects.toThrow(/Copilot couldn't run \/usage: Usage is unavailable/);
    expect(
      h.updates.slice(mark).filter((u) => u.sessionUpdate === "notice"),
    ).toEqual([]);
    h.close();
  });
});

describe("reply text", () => {
  it("strips escape sequences and fences terminal text", () => {
    expect(stripAnsi("\u001b[1mbold\u001b[0m \u001b]8;;x\u0007link")).toBe(
      "bold link",
    );
    expect(
      replyText({ kind: "text", text: "a\n  b\n", preserveAnsi: true }),
    ).toBe("```\na\n  b\n```");
    expect(codeBlock("x ``` y")).toBe("````\nx ``` y\n````");
  });
});
