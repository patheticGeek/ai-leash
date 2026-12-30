import { expect, it } from "vitest";
import type { Preferences, ThreadPickPatch } from "../types/index.ts";
import { splitPreferences, withPreferences } from "./preferences.ts";

it("knows which preferences are the computer's", () => {
  const patch = { composeMode: true, taskThreads: { model: null } };
  expect(splitPreferences(patch)).toEqual({
    host: { taskThreads: { model: null } },
    device: { composeMode: true },
  });
});

it("shows a change before the host has it", () => {
  const before = {
    composeMode: false,
    uiFontSize: 14,
    sideThreads: { effort: "low" },
    projectThreads: {},
    taskThreads: { agent: "claude", model: "opus", permission: "ask_first" },
  } as Preferences;
  const patch = {
    composeMode: true,
    taskThreads: { agent: "claude", model: null, effort: "high" },
  };
  expect(withPreferences(before, patch)).toEqual({
    composeMode: true,
    uiFontSize: 14,
    sideThreads: { effort: "low" },
    projectThreads: {},
    taskThreads: { agent: "claude", effort: "high", permission: "ask_first" },
  });
});

it("clears what was picked for the agent before", () => {
  const taskThreads = {
    agent: "claude",
    model: "opus",
    mode: "plan",
    permission: "ask_first",
  };
  const others = { sideThreads: {}, projectThreads: {} };
  const before = { ...others, taskThreads } as Preferences;
  const after = (patch: ThreadPickPatch) =>
    withPreferences(before, { taskThreads: patch }).taskThreads;
  expect(after({ agent: "claude" })).toEqual(taskThreads);
  expect(after({ agent: "codex", effort: "low" })).toEqual({
    agent: "codex",
    effort: "low",
    permission: "ask_first",
  });
  expect(after({ agent: null })).toEqual({ permission: "ask_first" });
});
