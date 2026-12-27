import type { BrowserInput, BrowserState } from "@ai-leash/core/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

const VIEW = {
  width: 400,
  height: 600,
  scale: 2,
  screen: { width: 1920, height: 1080 },
};

// What Rust is told, in order.
let calls: string[] = [];
let answer: Partial<BrowserState> = {};
// Answers the wait for a picture.
let sendPicture = (_: ArrayBuffer) => {};
let isSlow = false;
// The page Rust has for a tab nobody has told of yet.
let found: Partial<BrowserState> | null = null;

const state = (tabId: string, patch: Partial<BrowserState> = {}) => ({
  tabId,
  url: "",
  title: "",
  isLoading: false,
  canGoBack: false,
  canGoForward: false,
  error: null,
  blocked: null,
  dialog: null,
  ...patch,
});

// As `Frame::to_bytes` in Rust.
function picture(number: number, scale: number): ArrayBuffer {
  const bytes = new DataView(new ArrayBuffer(9));
  bytes.setUint32(0, number, true);
  bytes.setFloat32(4, scale, true);
  return bytes.buffer;
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

vi.mock("./tauriApi", () => {
  const log = async (...parts: unknown[]) => {
    calls.push(parts.join(" "));
  };
  const load = (name: string) => async (tabId: string, url: string) => {
    calls.push(`${name} ${url}`);
    if (isSlow) await settled();
    return state(tabId, answer);
  };
  return {
    api: {
      browserOpen: load("open"),
      browserNavigate: load("navigate"),
      browserHistory: (_: string, action: string) => log(action),
      browserAllowOnce: (_: string, host: string) => log("allow", host),
      browserShow: (_: string, view: typeof VIEW) => log("show", view.width),
      browserHide: () => {
        sendPicture(new ArrayBuffer(0));
        return log("hide");
      },
      browserNextFrame: (_: string, seen: number) => {
        calls.push(`picture after ${seen}`);
        return new Promise<ArrayBuffer>((resolve) => {
          sendPicture = resolve;
        });
      },
      browserInput: async (_: string, events: BrowserInput[]) => {
        calls.push(events.map((e) => ("text" in e ? e.text : "")).join("+"));
        if (isSlow) await settled();
      },
      browserClose: () => log("close"),
      browserState: async (tabId: string) => found && state(tabId, found),
      browserHandBack: (threadId: string) => log("hand back", threadId),
    },
  };
});

const pages = await import("./browserPages");

let tabs = 0;
let id = "";
const draw = vi.fn(async () => {});

// A tab on screen that shows http://a/, with nothing left to do.
async function open(): Promise<() => void> {
  answer = { url: "http://a/" };
  pages.restoreBrowserPage(id, "http://a/");
  pages.viewBrowserPage(id, VIEW);
  const hide = pages.followBrowserPictures(id, draw);
  await settled();
  calls = [];
  return hide;
}

beforeEach(() => {
  id = `browser:${++tabs}`;
  calls = [];
  answer = {};
  isSlow = false;
  draw.mockClear();
});

describe("browser pages", () => {
  it("opens a saved address once, when its tab is first on screen", async () => {
    answer = { url: "http://a/" };
    pages.restoreBrowserPage(id, "http://a/");
    await settled();
    expect(calls).toEqual([]);
    // StrictMode mounts a view twice.
    pages.viewBrowserPage(id, { ...VIEW });
    pages.followBrowserPictures(id, draw)();
    pages.restoreBrowserPage(id, "http://a/");
    pages.viewBrowserPage(id, { ...VIEW });
    pages.followBrowserPictures(id, draw);
    await settled();
    expect(calls).toEqual(["show 400", "picture after 0", "open http://a/"]);
  });

  it("draws each picture before it asks for the next", async () => {
    await open();
    let finish = () => {};
    draw.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    sendPicture(picture(7, 1.5));
    await settled();
    expect(draw).toHaveBeenCalledExactlyOnceWith({
      image: expect.any(Blob),
      scale: 1.5,
    });
    expect(calls).toEqual([]);
    finish();
    await settled();
    expect(calls).toEqual(["picture after 7"]);
  });

  it("hides the page with its tab and shows the same one again", async () => {
    const hide = await open();
    hide();
    await settled();
    pages.viewBrowserPage(id, VIEW);
    pages.followBrowserPictures(id, draw);
    pages.restoreBrowserPage(id, "http://a/");
    await settled();
    expect(calls).toEqual(["hide", "show 400", "picture after 0"]);
  });

  it("sends a size once, and only the last of several", async () => {
    await open();
    pages.viewBrowserPage(id, { ...VIEW, width: 1 });
    pages.viewBrowserPage(id, { ...VIEW, width: 2 });
    await settled();
    pages.viewBrowserPage(id, { ...VIEW, width: 2 });
    await settled();
    expect(calls).toEqual(["show 2"]);
  });

  it("sends the same size again for another device", async () => {
    await open();
    const emulated = { device: "Pixel 9", scale: 2.625, hasTouch: true };
    pages.viewBrowserPage(id, { ...VIEW, emulated });
    await settled();
    pages.viewBrowserPage(id, { ...VIEW, emulated: { ...emulated } });
    await settled();
    expect(calls).toEqual(["show 400"]);
  });

  it("sends what's typed meanwhile together, once the last arrived", async () => {
    await open();
    isSlow = true;
    for (const text of ["a", "b", "c"]) {
      void pages.sendBrowserInput(id, { type: "text", text });
    }
    expect(calls).toEqual(["a"]);
    await settled();
    await settled();
    expect(calls).toEqual(["a", "b+c"]);
  });

  it("shows an address as on its way until its page is there", async () => {
    await open();
    pages.goToAddress(id, "http://b/");
    await settled();
    expect(calls).toEqual(["navigate http://b/"]);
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

  it("has no page to show while the address is refused", async () => {
    await open();
    const blocked = { url: "http://b/", host: "b", isInPage: false };
    answer = { url: "http://a/", blocked };
    pages.goToAddress(id, "http://b/");
    await settled();
    expect(pages.hasPage(pages.getBrowserPage(id))).toBe(false);
    calls = [];
    answer = { url: "http://b/" };
    pages.openBlockedOnce(id, blocked);
    await settled();
    expect(calls).toEqual(["allow b", "navigate http://b/"]);
    expect(pages.hasPage(pages.getBrowserPage(id))).toBe(true);
  });

  it("keeps news that came before a load's own reply", async () => {
    await open();
    answer = { url: "http://a/" };
    isSlow = true;
    pages.goToAddress(id, "http://b/");
    await settled();
    pages.receiveBrowserState(state(id, { url: "http://b/", title: "B" }));
    await settled();
    expect(pages.getBrowserPage(id).state?.title).toBe("B");
  });

  it("closes again after a load that was still on its way", async () => {
    await open();
    isSlow = true;
    pages.goToAddress(id, "http://b/");
    await settled();
    pages.closeBrowserPage(id);
    pages.viewBrowserPage(id, VIEW);
    await settled();
    await settled();
    expect(calls).toEqual(["navigate http://b/", "close", "close"]);
    pages.receiveBrowserState(state(id, { url: "http://a/" }));
    expect(pages.getBrowserPage(id).state).toBeNull();
  });
});

describe("an agent's page", () => {
  const held = (control: "agent" | "user") => ({
    control,
    isWaiting: false,
    size: { device: null, width: 1280, height: 720, scale: 1, hasTouch: false },
  });

  it("is known without a tab, until it's gone, and then there's another", () => {
    const agent = held("agent");
    pages.receiveBrowserState(state(id, { url: "http://a/", agent }));
    const first = pages.getBrowserPage(id);
    expect(first.state?.url).toBe("http://a/");
    pages.receiveBrowserClosed(id);
    expect(pages.getBrowserPage(id).state).toBeNull();
    pages.receiveBrowserState(state(id, { url: "http://b/", agent }));
    expect(pages.getBrowserPage(id).run).not.toBe(first.run);
  });

  it("is looked up when it was there before the window", async () => {
    found = { url: "http://a/", agent: held("user") };
    pages.findAgentPage(id);
    await settled();
    found = null;
    expect(pages.getBrowserPage(id).state?.agent?.control).toBe("user");
  });

  it("is handed back only by who has it", () => {
    pages.receiveBrowserState(state(id, { agent: held("agent") }));
    pages.handBackAgentPage(id, "t");
    expect(calls).toEqual([]);
    pages.receiveBrowserState(state(id, { agent: held("user") }));
    pages.handBackAgentPage(id, "t");
    expect(calls).toEqual(["hand back t"]);
  });

  it("gets another size while it's on screen", async () => {
    pages.receiveBrowserState(state(id, { agent: held("user") }));
    const size = { ...held("user").size, width: 390, zoom: null };
    pages.resizeAgentPage(id, size);
    pages.viewBrowserPage(id, VIEW);
    pages.resizeAgentPage(id, size);
    await settled();
    expect(calls.filter((call) => call.startsWith("show"))).toEqual([
      "show 390",
    ]);
  });
});
