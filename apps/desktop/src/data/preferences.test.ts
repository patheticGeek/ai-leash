import type { HostPreferences, Preferences } from "@ai-leash/core/types";
import { MutationObserver } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));

const {
  bootPreferences,
  getPreferences,
  savePreferences,
  takeHostPreferences,
} = await import("./preferences");
const { queryClient } = await import("../lib/queryClient");

beforeEach(async () => {
  invoke.mockReset();
  invoke.mockImplementation(async (command, args) => {
    if (command === "get_host_preferences") return { ideCommand: "code" };
    if (command === "get_device_preferences") return { composerMaxRows: 6 };
    return args.patch;
  });
  await bootPreferences();
});

it("reads both halves as one, and saves each where it belongs", async () => {
  expect(getPreferences()).toEqual({ ideCommand: "code", composerMaxRows: 6 });
  invoke.mockClear();
  await savePreferences({ composerMaxRows: 8 });
  expect(invoke.mock.calls).toEqual([
    ["set_device_preferences", { patch: { composerMaxRows: 8 } }],
  ]);
  invoke.mockClear();
  const patch = { ideCommand: "zed", composerMaxRows: 9 };
  expect(await savePreferences(patch)).toEqual(patch);
  expect(invoke.mock.calls).toEqual([
    ["set_host_preferences", { patch: { ideCommand: "zed" } }],
    ["set_device_preferences", { patch: { composerMaxRows: 9 } }],
  ]);
});

it("takes what a phone changed, except what's being saved here", async () => {
  const changed = {
    ideCommand: "vim",
    autoResumeOnLimit: true,
  } as HostPreferences;
  let finish: (() => void) | undefined;
  const write = new MutationObserver(queryClient, {
    mutationKey: ["preferences", "set"],
    mutationFn: (_patch: Partial<Preferences>) =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  }).mutate({ ideCommand: "zed" });
  takeHostPreferences(changed);
  expect(getPreferences()).toMatchObject({
    ideCommand: "zed",
    autoResumeOnLimit: true,
    composerMaxRows: 6,
  });
  await vi.waitFor(() => expect(finish).toBeDefined());
  finish?.();
  await write;
  takeHostPreferences(changed);
  expect(getPreferences().ideCommand).toBe("vim");
});
