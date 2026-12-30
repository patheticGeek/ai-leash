import type { FileText, WriteFileParams } from "@ai-leash/core/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  askedFor,
  hostHas,
  projectRow,
  request,
  tell,
  tellAnew,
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
vi.mock("../data/threadStreams", () => ({
  threadStreams: { load: () => Promise.resolve() },
}));

const { useAppStore } = await import("./index");
const { shownCheckout } = await import("./projectSlice");
const { followCheckout } = await import("./shownCheckout");
const { bootProjects } = await import("../data/projects");
const { bootThreads } = await import("../data/threads");
const { queryClient } = await import("../lib/queryClient");
const { qk } = await import("../data/keys");

const store = () => useAppStore.getState();
const shop = projectRow("shop");
const root = shop.rootPath;
const thread = threadRow("open", { projectId: shop.id });
await Promise.all([bootProjects(), bootThreads()]);

const page = (text: string, more: Partial<FileText> = {}) => ({
  text,
  page: 0,
  pageCount: 1,
  version: text,
  ...more,
});
// What the files say, by path.
let texts: Record<string, string> = {};
const paths = () => askedFor("files.text").map((p) => (p as FileText).path);
const isOld = (key: readonly unknown[]) =>
  queryClient.getQueryState(key)?.isInvalidated;

describe("the checkout on screen", () => {
  let stop = () => {};
  beforeEach(async () => {
    vi.useFakeTimers();
    queryClient.clear();
    request.mockReset().mockImplementation(async (method, params) => {
      if (method !== "files.text") return {};
      return page(texts[(params as FileText).path]);
    });
    hostHas([shop], { threads: [thread] });
    texts = { [`${root}/a.ts`]: "one", [`${root}/src/b.ts`]: "two" };
    await store().openThread("open");
    await store().openFile(`${root}/a.ts`, "a.ts");
    await store().openFile(`${root}/src/b.ts`, "b.ts");
    const shown = shownCheckout(store());
    if (!shown) throw new Error("no checkout");
    tellAnew("checkout", { path: root, branch: "main" });
    stop = followCheckout(shown);
    await vi.runAllTimersAsync();
    // As if they were read now.
    queryClient.setQueryData(qk.folder(root, ""), []);
    queryClient.setQueryData(qk.folder(root, "src"), []);
    queryClient.setQueryData(qk.changes(root), {});
    request.mockClear();
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
  });

  it("has what's in a changed folder read again, and only that", async () => {
    texts[`${root}/src/b.ts`] = "three";
    tell("checkout", { type: "files", folders: ["src"] });
    expect(isOld(qk.folder(root, "src"))).toBe(true);
    expect(isOld(qk.folder(root, ""))).toBe(false);
    expect(isOld(qk.changes(root))).toBe(false);
    await vi.runAllTimersAsync();
    // Git is asked once a burst is over.
    expect(isOld(qk.changes(root))).toBe(true);
    expect(paths()).toEqual([`${root}/src/b.ts`]);
    const contents = store().openFiles.map((f) => f.content);
    expect(contents).toEqual(["one", "three"]);
  });

  it("has all of it read again when the host can't say which", async () => {
    store().updateContent(`${root}/a.ts`, "mine");
    tell("checkout", { type: "files" });
    expect(isOld(qk.folder(root, ""))).toBe(true);
    await vi.runAllTimersAsync();
    // What was typed stays.
    expect(paths()).toEqual([`${root}/src/b.ts`]);
    expect(store().openFiles[0]?.content).toBe("mine");
  });

  it("reads a file once at a time, however often it's written", async () => {
    const a = `${root}/a.ts`;
    const reads: (() => void)[] = [];
    request.mockImplementation(async () => {
      await new Promise<void>((done) => reads.push(done));
      return page(texts[a] ?? "");
    });
    for (const text of ["1", "2", "3"]) {
      texts[a] = text;
      tell("checkout", { type: "files", folders: [""] });
    }
    expect(reads).toHaveLength(1);
    reads[0]?.();
    await vi.runAllTimersAsync();
    // Once more, for what happened meanwhile.
    expect(reads).toHaveLength(2);
    texts[a] = "4";
    reads[1]?.();
    await vi.runAllTimersAsync();
    expect(reads).toHaveLength(2);
    expect(store().openFiles[0]?.content).toBe("4");
  });

  it("reads one that was written while it was read once more, with the next change", async () => {
    const a = `${root}/a.ts`;
    const pages = [
      page("1", { pageCount: 2 }),
      page("2", { page: 1, pageCount: 2 }),
    ];
    request.mockImplementation(async (method) =>
      method === "files.text" ? (pages.shift() ?? page("whole")) : {},
    );
    tell("checkout", { type: "files", folders: [""] });
    await vi.runAllTimersAsync();
    expect(paths()).toEqual([a, a]);
    expect(store().openFiles[0]).toMatchObject({
      content: "12",
      isStale: true,
    });
    // Wherever that is, and however many there are.
    tell("checkout", { type: "files", folders: ["docs"] });
    await vi.runAllTimersAsync();
    expect(paths()).toEqual([a, a, a]);
    expect(store().openFiles[0]?.content).toBe("whole");
    expect(store().openFiles[0]?.isStale).toBeUndefined();
    tell("checkout", { type: "files", folders: ["docs"] });
    await vi.runAllTimersAsync();
    expect(paths()).toHaveLength(3);
  });

  describe("a save", () => {
    const a = `${root}/a.ts`;
    const file = () => store().openFiles[0];
    const written = () => askedFor("files.write");
    // As the host does it, with a file's text as its version.
    const write = (params: object) => {
      const { path, text, version } = params as WriteFileParams;
      const now = texts[path];
      if (version !== undefined && version !== now) {
        return { type: "changed", version: now };
      }
      texts[path] = text;
      return { type: "written", version: text };
    };
    beforeEach(() => {
      request.mockImplementation(async (method, params) =>
        method === "files.write"
          ? write(params)
          : page(texts[(params as FileText).path] ?? ""),
      );
    });

    it("goes on from the one before it", async () => {
      store().updateContent(a, "mine");
      const first = store().saveFile(a);
      const second = store().saveFile(a);
      await Promise.all([first, second]);
      expect(written()).toMatchObject([
        { text: "mine", version: "one" },
        { text: "mine", version: "mine" },
      ]);
      expect(file()).toMatchObject({ dirty: false, hostVersion: "mine" });
    });

    it("leaves what's typed meanwhile unsaved", async () => {
      store().updateContent(a, "mine");
      const saved = store().saveFile(a);
      await Promise.resolve();
      await Promise.resolve();
      store().updateContent(a, "mine too");
      await saved;
      expect(written()).toMatchObject([{ text: "mine" }]);
      expect(file()).toMatchObject({ content: "mine too", dirty: true });
    });

    it("doesn't go over what else was written, until it's told to", async () => {
      store().updateContent(a, "mine");
      texts[a] = "an agent's";
      await store().saveFile(a);
      await store().saveFile(a);
      expect(texts[a]).toBe("an agent's");
      expect(file()).toMatchObject({ dirty: true, otherVersion: "an agent's" });
      await store().saveFile(a, true);
      expect(texts[a]).toBe("mine");
      expect(file()?.dirty).toBe(false);
      expect(file()?.otherVersion).toBeUndefined();
    });

    it("can make way for what else was written", async () => {
      store().updateContent(a, "mine");
      texts[a] = "an agent's";
      await store().saveFile(a);
      await store().discardEdits(a);
      expect(file()).toMatchObject({ content: "an agent's", dirty: false });
      expect(file()?.otherVersion).toBeUndefined();
    });

    it("writes back a file that's gone, once it's known to be", async () => {
      store().updateContent(a, "mine");
      delete texts[a];
      await store().saveFile(a);
      expect(file()).toMatchObject({ dirty: true, deleted: true });
      await store().saveFile(a);
      expect(texts[a]).toBe("mine");
      expect(file()).toMatchObject({ dirty: false, deleted: false });
    });
  });

  it("follows what's checked out, and a turn's end", async () => {
    const branch = () => queryClient.getQueryData(qk.checkout(root));
    expect(branch()).toEqual({ path: root, branch: "main" });
    tell("checkout", { type: "git", checkout: { path: root, branch: "fix" } });
    expect(branch()).toEqual({ path: root, branch: "fix" });
    await vi.runAllTimersAsync();
    expect(isOld(qk.changes(root))).toBe(true);
    expect(isOld(qk.folder(root, ""))).toBe(false);

    queryClient.setQueryData(qk.changes(root), {});
    const running = { ...thread, runningSince: 1 };
    tellThreads({ type: "changed", thread: running });
    tellThreads({ type: "changed", thread });
    await vi.runAllTimersAsync();
    expect(isOld(qk.changes(root))).toBe(true);
  });
});
