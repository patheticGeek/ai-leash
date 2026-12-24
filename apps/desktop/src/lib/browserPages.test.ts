import type { BrowserState } from "@ai-leash/core/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

const BOX = { x: 600, y: 80, width: 400, height: 600 };
const SHOWN = { isShown: true, isCovered: false, bounds: BOX };
const COVERED = { ...SHOWN, isCovered: true };

// What Rust is told, in order.
let calls: string[] = [];
let answer: Partial<BrowserState> = {};
let snapshot: () => Promise<ArrayBuffer>;
const release = vi.fn();

const state = (tabId: string, patch: Partial<BrowserState> = {}) => ({
  tabId,
  url: "",
  title: "",
  isLoading: false,
  canGoBack: false,
  canGoForward: false,
  error: null,
  blocked: null,
  ...patch,
});

vi.mock("./browserPicture", () => ({
  loadPicture: async () => ({ url: "blob:picture", release }),
  painted: async () => {},
}));
vi.mock("./tauriApi", () => {
  const log = async (...parts: unknown[]) => {
    calls.push(parts.join(" "));
  };
  const load = (name: string) => async (tabId: string, url: string) => {
    calls.push(`${name} ${url}`);
    return state(tabId, answer);
  };
  return {
    api: {
      browserOpen: load("open"),
      browserNavigate: load("navigate"),
      browserHistory: (_: string, action: string) => log(action),
      browserAllowOnce: (_: string, host: string) => log("allow", host),
      browserSetBounds: (_: string, b: typeof BOX) => log("bounds", b.x),
      browserSetVisible: (_: string, isOn: boolean) =>
        log(isOn ? "show" : "hide"),
      browserFocus: () => log("focus"),
      browserSnapshot: () => {
        calls.push("snapshot");
        return snapshot();
      },
      browserClose: () => log("close"),
    },
  };
});

const pages = await import("./browserPages");
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

let tabs = 0;
let id = "";

// A tab showing http://a/, with nothing left to do.
async function open() {
  answer = { url: "http://a/" };
  pages.placeBrowserPage(id, SHOWN);
  pages.restoreBrowserPage(id, "http://a/");
  await settled();
  calls = [];
}

beforeEach(() => {
  id = `browser:${++tabs}`;
  calls = [];
  answer = {};
  snapshot = async () => new ArrayBuffer(1);
  release.mockClear();
});

describe("browser pages", () => {
  it("opens a saved address once, however often its view mounts", async () => {
    answer = { url: "http://a/" };
    pages.placeBrowserPage(id, SHOWN);
    pages.restoreBrowserPage(id, "http://a/");
    pages.hideBrowserPage(id);
    pages.placeBrowserPage(id, SHOWN);
    pages.restoreBrowserPage(id, "http://a/");
    await settled();
    expect(calls.filter((c) => c.startsWith("open"))).toEqual([
      "open http://a/",
    ]);
    expect(calls).not.toContain("hide");
  });

  it("hides the page with its tab and shows the same one again", async () => {
    await open();
    pages.hideBrowserPage(id);
    await settled();
    pages.placeBrowserPage(id, SHOWN);
    pages.restoreBrowserPage(id, "http://a/");
    await settled();
    expect(calls).toEqual(["hide", "show"]);
  });

  it("sends a place once, and only the last of several", async () => {
    await open();
    pages.placeBrowserPage(id, { ...SHOWN, bounds: { ...BOX, x: 1 } });
    pages.placeBrowserPage(id, { ...SHOWN, bounds: { ...BOX, x: 2 } });
    await settled();
    pages.placeBrowserPage(id, { ...SHOWN, bounds: { ...BOX, x: 2 } });
    await settled();
    expect(calls).toEqual(["bounds 2"]);
  });

  it("shows a picture before it hides the page under a menu", async () => {
    await open();
    pages.placeBrowserPage(id, COVERED);
    await settled();
    expect(calls).toEqual(["snapshot", "hide"]);
    expect(pages.getBrowserPage(id).picture).toBe("blob:picture");
    pages.placeBrowserPage(id, SHOWN);
    await settled();
    expect(calls).toEqual(["snapshot", "hide", "show"]);
    expect(pages.getBrowserPage(id).picture).toBeNull();
    expect(release).toHaveBeenCalledOnce();
  });

  it("leaves the page be when the menu is gone before the picture", async () => {
    await open();
    let finish = (_: ArrayBuffer) => {};
    snapshot = () => new Promise((resolve) => (finish = resolve));
    pages.placeBrowserPage(id, COVERED);
    await settled();
    pages.placeBrowserPage(id, SHOWN);
    finish(new ArrayBuffer(1));
    await settled();
    expect(calls).toEqual(["snapshot"]);
    expect(pages.getBrowserPage(id).picture).toBeNull();
    expect(release).toHaveBeenCalledOnce();
  });

  it("hides the page even when no picture can be taken", async () => {
    await open();
    snapshot = () => Promise.reject(new Error("no page"));
    pages.placeBrowserPage(id, COVERED);
    await settled();
    expect(calls).toEqual(["snapshot", "hide"]);
    pages.placeBrowserPage(id, SHOWN);
    await settled();
    expect(calls).toEqual(["snapshot", "hide", "show"]);
  });

  it("takes the keyboard only while nothing covers the page", async () => {
    await open();
    pages.focusBrowserPage(id);
    await settled();
    expect(calls).toEqual(["focus"]);
    pages.placeBrowserPage(id, COVERED);
    await settled();
    calls = [];
    pages.focusBrowserPage(id);
    pages.placeBrowserPage(id, SHOWN);
    await settled();
    expect(calls).toEqual(["show"]);
    pages.focusBrowserPage(id);
    await settled();
    expect(calls).toEqual(["show", "focus"]);
  });

  it("shows an address as on its way until its page is there", async () => {
    await open();
    pages.goToAddress(id, "http://b/");
    await settled();
    expect(calls).toEqual(["navigate http://b/", "focus"]);
    expect(pages.getBrowserPage(id).pending?.url).toBe("http://b/");
    pages.receiveBrowserState(state(id, { url: "http://b/" }));
    expect(pages.getBrowserPage(id).pending).toBeNull();
  });

  it("doesn't wait for a page that's already shown", async () => {
    await open();
    pages.goToAddress(id, "http://a/");
    expect(pages.getBrowserPage(id).pending).toBeNull();
  });

  it("stops waiting when loading stops", async () => {
    await open();
    pages.goToAddress(id, "http://b/");
    pages.stopBrowserPage(id);
    await settled();
    expect(pages.getBrowserPage(id).pending).toBeNull();
    expect(calls).toContain("stop");
  });

  it("hides the page while the address is refused", async () => {
    await open();
    const blocked = { url: "http://b/", host: "b", isInPage: false };
    answer = { url: "http://a/", blocked };
    pages.goToAddress(id, "http://b/");
    await settled();
    expect(calls).toEqual(["navigate http://b/", "hide"]);
    calls = [];
    answer = { url: "http://b/" };
    pages.openBlockedOnce(id, blocked);
    await settled();
    expect(calls).toEqual(["allow b", "navigate http://b/", "show", "focus"]);
  });

  it("keeps news that came before a load's own reply", async () => {
    await open();
    answer = { url: "http://a/" };
    pages.goToAddress(id, "http://b/");
    await Promise.resolve();
    pages.receiveBrowserState(state(id, { url: "http://b/", title: "B" }));
    await settled();
    expect(pages.getBrowserPage(id).state?.title).toBe("B");
  });

  it("closes again after a load that was still on its way", async () => {
    pages.placeBrowserPage(id, SHOWN);
    pages.restoreBrowserPage(id, "http://a/");
    await Promise.resolve();
    pages.closeBrowserPage(id);
    pages.placeBrowserPage(id, SHOWN);
    await settled();
    expect(calls[calls.length - 1]).toBe("close");
    expect(calls).not.toContain("show");
    pages.receiveBrowserState(state(id, { url: "http://a/" }));
    expect(pages.getBrowserPage(id).state).toBeNull();
  });
});
