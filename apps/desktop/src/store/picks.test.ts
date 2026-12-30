import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  askedFor,
  hostHas,
  request,
  tellThreads,
  threadRow,
} from "../lib/fakeHost";

const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
});
vi.mock("../lib/host", () => import("../lib/fakeHost"));

const { currentPick, threadReady, useAppStore } = await import("./index");
const { bootThreads } = await import("../data/threads");
const { LS_KEYS } = await import("../lib/localStorageKeys");

const store = () => useAppStore.getState();
const pick = () => currentPick(store(), "t");
const row = (more: object) => ({
  type: "changed" as const,
  thread: threadRow("t", { pick: { agent: "claude", model: "opus", ...more } }),
});

await bootThreads();
beforeEach(() => {
  request.mockReset();
  request.mockResolvedValue({});
  useAppStore.setState({ pickChanges: {} });
  hostHas([], { threads: [row({}).thread] });
});

describe("what's picked for a thread", () => {
  it("shows at once, and is the host's once it's saved", async () => {
    let answer = (_: unknown) => {};
    request.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    store().changePick("t", { effort: "high" });
    expect(pick()).toMatchObject({ model: "opus", effort: "high" });
    // Another client picks a model meanwhile.
    tellThreads(row({ model: "sonnet" }));
    expect(pick()).toMatchObject({ model: "sonnet", effort: "high" });
    // The host tells of a change before it answers.
    await vi.waitFor(() => expect(askedFor("threads.pick")).toHaveLength(1));
    tellThreads(row({ model: "sonnet", effort: "high" }));
    answer({});
    await threadReady("t");
    expect(store().pickChanges).toEqual({});
    expect(pick()).toMatchObject({ model: "sonnet", effort: "high" });
  });

  it("goes back to what's saved when it can't be", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    request.mockRejectedValueOnce(new Error("no"));
    store().changePick("t", { model: "haiku" });
    expect(pick().model).toBe("haiku");
    await threadReady("t");
    expect(pick().model).toBe("opus");
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });

  it("is saved in the order it was picked", async () => {
    // By the host, in the order the answers come: the first takes longest.
    const saved: unknown[] = [];
    let answer = () => {};
    request.mockImplementation(async (_, params) => {
      if (saved.length === 0) await new Promise<void>((r) => (answer = r));
      saved.push(params);
      return {};
    });
    store().changePick("t", { model: "haiku" });
    store().changePick("t", { model: "sonnet" });
    store().changePick("t", { effort: "low" });
    store().changePick("t", { model: "opus", mode: "plan" });
    await vi.waitFor(() => expect(askedFor("threads.pick")).toHaveLength(1));
    expect(pick()).toMatchObject({ model: "opus", effort: "low" });
    let isReady = false;
    const ready = threadReady("t").then(() => {
      isReady = true;
    });
    expect(isReady).toBe(false);
    answer();
    await ready;
    expect(saved).toEqual([
      { threadId: "t", model: "haiku" },
      { threadId: "t", model: "opus", effort: "low", mode: "plan" },
    ]);
    expect(store().pickChanges).toEqual({});
  });

  it("takes over what an old window kept, once", async () => {
    const acp = { kind: "acp", acpActiveId: "gemini", acpModel: "pro" };
    const keep = () => {
      storage.set(LS_KEYS.backendByThread, JSON.stringify({ t: acp, u: acp }));
      storage.set(LS_KEYS.permissionMode, JSON.stringify({ t: "bypass" }));
    };
    keep();
    // Neither goes before the host has them.
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    request.mockRejectedValueOnce(new Error("no"));
    await store().importOldPicks();
    expect(storage.size).toBe(2);
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();

    await store().importOldPicks();
    expect(storage.size).toBe(0);
    await store().importOldPicks();
    // `u` isn't loaded here.
    const gemini = { agent: "gemini", model: "pro", effort: null, mode: null };
    const picks = [
      { threadId: "t", ...gemini, permission: "full_access" },
      { threadId: "u", ...gemini },
    ];
    expect(askedFor("threads.import_picks")).toEqual([{ picks }, { picks }]);
  });

  it("is saved before a new thread is asked for", async () => {
    let answer = (_: unknown) => {};
    request.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    store().changePick("t", { model: "haiku" });
    const opened = store().startNewThread(null);
    await new Promise((resolve) => setTimeout(resolve));
    expect(store().draft).toBeNull();
    answer({});
    await opened;
    expect(store()).toMatchObject({ pickChanges: {}, draft: { pick: {} } });
  });
});
