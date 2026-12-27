import { beforeEach, describe, expect, it, vi } from "vitest";
import { askedFor, hostHas, projectRow, request } from "../lib/fakeHost";

const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
});
vi.mock("../lib/host", () => import("../lib/fakeHost"));

const { useAppStore } = await import("./index");
const { drafts } = await import("../data/drafts");
const { bootProjects } = await import("../data/projects");
const { bootThreads, getThreads } = await import("../data/threads");
const { peekThreadStream } = await import("../data/threadStreams");
const { LS_KEYS } = await import("../lib/localStorageKeys");

const store = () => useAppStore.getState();
const project = projectRow("a");
const image = {
  id: "file-1",
  kind: "image" as const,
  name: "shot.png",
  mime: "image/png",
  size: 9,
};
const message = {
  clientId: "c",
  text: "Look at this",
  attachments: [image],
  time: 1,
};

await Promise.all([bootProjects(), bootThreads()]);
beforeEach(async () => {
  storage.clear();
  request.mockReset();
  request.mockResolvedValue({});
  hostHas([project], {});
  await store().startNewThread(project.rootPath);
});

describe("a new thread", () => {
  it("keeps what's picked for it, another agent's own apart", () => {
    store().pickForDraft({ agent: "claude", effort: "high" });
    store().pickForDraft({ model: "opus", permission: "ask_first" });
    expect(store().draft?.pick).toEqual({
      agent: "claude",
      model: "opus",
      effort: "high",
      permission: "ask_first",
    });
    const none = { model: null, effort: null, mode: null };
    store().pickForDraft({ agent: "other", ...none });
    expect(store().draft?.pick).toEqual({
      agent: "other",
      permission: "ask_first",
    });
  });

  it("starts with its first message and picks, and shows at once", async () => {
    store().pickForDraft({ agent: "claude" });
    const started = store().startDraft(message);
    const id = store().activeThreadId ?? "";
    expect(store().draft).toBeNull();
    expect(peekThreadStream(id)?.pending).toBe(message);
    expect(getThreads().map((t) => t.id)).toEqual([id]);
    expect(await started).toBe(id);
    expect(askedFor("threads.start")).toEqual([
      {
        threadId: id,
        projectId: project.id,
        pick: { agent: "claude" },
        clientId: "c",
        text: "Look at this",
        attachments: ["file-1"],
      },
    ]);
    expect(storage.get(LS_KEYS.lastActiveThread)).toBe(id);
  });

  it("is a new thread again when it can't be started", async () => {
    const { draft } = store();
    request.mockRejectedValue(new Error("That agent is off."));
    await expect(store().startDraft(message)).rejects.toThrow("off");
    expect(store()).toMatchObject({ activeThreadId: null, draft });
    expect(getThreads()).toEqual([]);
    expect(storage.has(LS_KEYS.lastActiveThread)).toBe(false);
  });

  it("keeps what's typed in it while it can't be started", async () => {
    let refuse = (_: Error) => {};
    request.mockReturnValueOnce(new Promise((_, no) => (refuse = no)));
    const started = store().startDraft(message);
    const threadId = store().activeThreadId ?? "";
    drafts.change({ threadId }, (d) => ({ ...d, text: "And this" }));
    refuse(new Error("That agent is off."));
    await expect(started).rejects.toThrow("off");
    expect(drafts.read({ projectId: project.id }).text).toBe("And this");
    expect(drafts.read({ threadId }).text).toBe("");
  });

  it("stays closed if something else was opened before that failed", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    let refuse = (_: Error) => {};
    request.mockReturnValueOnce(new Promise((_, no) => (refuse = no)));
    const started = store().startDraft(message);
    await store().startNewThread(null);
    refuse(new Error("no"));
    await expect(started).rejects.toThrow("no");
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
    expect(store().draft).toMatchObject({ projectRoot: null });
  });
});
