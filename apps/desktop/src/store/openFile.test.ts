import type { DevicePreferences, FileText } from "@ai-leash/core/types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { hostHas, projectRow, request, tell, threadRow } from "../lib/fakeHost";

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
const { bootPreferences, getPreferences } = await import("../data/preferences");
const { bootProjects } = await import("../data/projects");
const { bootThreads } = await import("../data/threads");

const store = () => useAppStore.getState();
const shop = projectRow("shop");
const root = shop.rootPath;
await Promise.all([bootPreferences(), bootProjects(), bootThreads()]);

const opensAs = (htmlOpensAs: DevicePreferences["htmlOpensAs"]) =>
  tell("device_preferences", {
    type: "changed",
    preferences: { ...getPreferences(), htmlOpensAs },
  });

const page = `${root}/site/index.html`;
const tabs = () => store().panelTabs.map((t) => t.id);

describe("opening an HTML file", () => {
  beforeEach(async () => {
    request.mockReset().mockImplementation(async (method, params) => {
      if (method !== "files.text") return {};
      const text: FileText = {
        path: (params as FileText).path,
        text: "<h1>Hi</h1>",
        firstLine: 1,
        lineCount: 1,
        page: 0,
        pageCount: 1,
        version: "1",
      };
      return text;
    });
    opensAs("preview");
    hostHas([shop], {
      threads: [threadRow("open", { projectId: shop.id })],
    });
    await store().openThread("open");
    for (const id of tabs()) store().closeTab(id);
  });

  it("shows its page, which the file tree highlights", async () => {
    await store().openFile(page, "index.html");
    expect(store().panelTabs).toMatchObject([{ kind: "browser", path: page }]);
    expect(store().activePath).toBe(page);
    expect(store().openFiles).toEqual([]);
  });

  it("opens the editor for particular lines", async () => {
    await store().openFile(page, "index.html", { startLine: 1, endLine: 1 });
    expect(tabs()).toEqual([`file:${page}`]);
  });

  it("opens the editor when the setting says Source", async () => {
    opensAs("source");
    await store().openFile(page, "index.html");
    expect(tabs()).toEqual([`file:${page}`]);
  });

  it("leaves other files to the editor", async () => {
    await store().openFile(`${root}/a.ts`, "a.ts");
    expect(tabs()).toEqual([`file:${root}/a.ts`]);
  });

  it("has its page follow a rename, and close with the file", async () => {
    await store().openFile(page, "index.html");
    const moved = `${root}/dist/index.html`;
    store().followMovedPath(`${root}/site`, `${root}/dist`);
    expect(store().panelTabs).toMatchObject([{ path: moved }]);
    expect(store().activePanelTabId).toBe(tabs()[0]);

    store().handleDeletedPath(`${root}/dist`);
    expect(tabs()).toEqual([]);
  });
});
