import type { Agent, ComposerOptions } from "@ai-leash/core/types";
import { describe, expect, it, vi } from "vitest";
import { messageBox, tell } from "../lib/fakeHost";

vi.mock("../lib/host", () => import("../lib/fakeHost"));

const { loadComposer, withPicked } = await import("./composer");
const { qk } = await import("./keys");
const { queryClient } = await import("../lib/queryClient");

const choices = (value: string, ...values: string[]) => ({
  value,
  options: values.map((v) => ({ value: v, name: v.toUpperCase() })),
});
const claude: Agent = {
  id: "claude",
  name: "Claude",
  isExternal: true,
  models: choices("", "opus", "haiku").options,
  mode: choices("ask", "ask", "plan"),
};
const local: Agent = {
  id: "local",
  name: "Local",
  models: choices("", "qwen").options,
  defaultModel: "qwen",
};
const agents = [claude, local];
const told: ComposerOptions = {
  agent: { id: "claude", name: "Claude", isExternal: true },
  model: "opus",
  modelName: "Opus 5",
  mode: choices("ask", "ask", "plan"),
  commands: [{ name: "review", description: "" }],
};

describe("what's just picked", () => {
  it("shows before the host has it, and the rest stays", () => {
    expect(withPicked(told, undefined, agents)).toBe(told);
    const options = withPicked(told, { mode: "plan" }, agents);
    expect(options).toMatchObject({
      model: "opus",
      modelName: "Opus 5",
      mode: { value: "plan" },
      commands: told.commands,
    });
    expect(options.permission).toBeUndefined();
    const { model, modelName } = withPicked(told, { model: "haiku" }, agents);
    expect([model, modelName]).toEqual(["haiku", "HAIKU"]);
  });

  it("is another agent with what that one has", () => {
    const pick = { agent: "local", model: null, effort: null, mode: null };
    expect(withPicked(told, pick, agents)).toEqual({
      agent: { id: "local", name: "Local" },
      model: "qwen",
      modelName: "QWEN",
    });
  });
});

it("has a message box there before it's shown", async () => {
  const loaded = loadComposer({ threadId: "t" });
  const queue = [{ id: 1, text: "Then this" }];
  // A newer host's, too.
  tell("composer", { type: "queue", queue }, { type: "unknown" });
  await loaded;
  const state = queryClient.getQueryData(qk.composer({ threadId: "t" }));
  expect(state).toEqual(messageBox({ queue }));
});
