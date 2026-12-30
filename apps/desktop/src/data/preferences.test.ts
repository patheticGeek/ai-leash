import { HostCallError } from "@ai-leash/core/host";
import type { DevicePreferences } from "@ai-leash/core/types";
import { splitPreferences } from "@ai-leash/core/workspace";
import { beforeEach, expect, it, vi } from "vitest";
import { request, tell, tellAnew } from "../lib/fakeHost";

vi.mock("../lib/host", () => import("../lib/fakeHost"));

const {
  bootPreferences,
  getPreferences,
  savePreferences,
  setPreferences,
  subscribePreferences,
} = await import("./preferences");

const picks = { sideThreads: {}, projectThreads: {}, taskThreads: {} };
const settled = () => new Promise((resolve) => setTimeout(resolve));

await bootPreferences();
beforeEach(() => {
  request.mockReset();
  request.mockResolvedValue({});
  tellAnew("preferences", { ...picks, ideCommand: "code" });
});

it("shows a change at once, and as the host keeps it once that's saved", async () => {
  const seen: number[] = [];
  const stop = subscribePreferences((next) => seen.push(next.composerMaxRows));
  let save = (_: object) => {};
  request.mockReturnValueOnce(new Promise((resolve) => (save = resolve)));

  setPreferences({ composerMaxRows: 1 });
  setPreferences({ composerMaxRows: 12 });
  expect(getPreferences().composerMaxRows).toBe(12);
  await settled();
  // The second waits for the first.
  expect(request.mock.calls).toEqual([
    ["device_preferences.update", { changes: { composerMaxRows: 1 } }],
  ]);
  // What the host makes of the first doesn't go over the second.
  const { device } = splitPreferences(getPreferences());
  const preferences = { ...device, composerMaxRows: 3 } as DevicePreferences;
  tell("device_preferences", { type: "changed", preferences });
  expect(getPreferences().composerMaxRows).toBe(12);
  save({});
  await settled();
  expect(request).toHaveBeenCalledTimes(2);
  // Nothing more was told, so it's what the host said last.
  expect(getPreferences().composerMaxRows).toBe(3);
  expect(seen).toEqual([1, 12, 3]);
  stop();
});

it("keeps the space of a command that's still being typed", async () => {
  const typed: (string | undefined)[] = [];
  const stop = subscribePreferences((next) => typed.push(next.ideCommand));
  request.mockImplementation(async (_method, patch) => {
    tell("preferences", {
      type: "changed",
      preferences: { ...picks, ...patch },
    });
    return {};
  });
  setPreferences({ ideCommand: "code " });
  await settled();
  setPreferences({ ideCommand: "code -" });
  await settled();
  expect(new Set(typed)).toEqual(new Set(["code ", "code -"]));
  expect(getPreferences().ideCommand).toBe("code -");
  stop();
});

it("goes back to what the host has when that can't be saved", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  request.mockRejectedValueOnce(new Error("The disk is full."));
  setPreferences({ ideCommand: "zed" });
  expect(getPreferences().ideCommand).toBe("zed");
  await settled();
  expect(getPreferences().ideCommand).toBe("code");
  expect(logged).toHaveBeenCalled();
  logged.mockRestore();
});

it("says why the host refuses a value", async () => {
  const message = "[ isn't a valid glob pattern";
  const refused = new HostCallError({ code: "invalid_params", message });
  request.mockRejectedValueOnce(refused);
  const saved = savePreferences({ watcherExclude: ["["] });
  expect(getPreferences().watcherExclude).toBeUndefined();
  await expect(saved).rejects.toBe(refused);
  // The next still goes out.
  await savePreferences({ taskThreads: { agent: "claude" } });
  expect(request).toHaveBeenLastCalledWith("preferences.update", {
    taskThreads: { agent: "claude" },
  });
});
