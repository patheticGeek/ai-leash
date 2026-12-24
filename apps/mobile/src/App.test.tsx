import type { RemotePrompt } from "@ai-leash/core/remote";
import { createStaticUiHost } from "@ai-leash/ui/host";
import { UiRoot } from "@ai-leash/ui/shell";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "./App";
import { createBrowserLink } from "./link/browserLink";
import type { ComputerLink, HostLink, LinkState } from "./link/hostLink";

// The whole app against the demo's script, without a phone.

let link: HostLink;
let root: Root;
let page: HTMLElement;

const text = () => page.textContent ?? "";
const demo = () => link.getState()?.computers[0] as ComputerLink;
const press = (label: string, within: HTMLElement = page) =>
  act(async () => {
    const buttons = [...within.querySelectorAll<HTMLElement>("button")];
    const button = buttons.find(
      (b) => (b.getAttribute("aria-label") ?? b.textContent) === label,
    );
    if (!button) throw new Error(`No button "${label}" in: ${text()}`);
    button.click();
  });
const dialog = () => document.querySelector<HTMLElement>("dialog[open]");
const status = (label: string) => page.querySelector(`[aria-label="${label}"]`);
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  window.location.hash = "";
  localStorage.clear();
  link = createBrowserLink();
  page = document.body.appendChild(document.createElement("div"));
  root = createRoot(page);
  await act(async () => {
    root.render(
      <UiRoot host={createStaticUiHost()}>
        <App link={link} role="main" version="0.2.0" isDevBuild />
      </UiRoot>,
    );
  });
  await press("Try the demo");
  await wait(0);
});

afterEach(async () => {
  await act(async () => root.unmount());
  page.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("lists the computer's threads", () => {
  expect(text()).toContain("studio-laptop");
  expect(text()).toContain("Speed up the checkout page");
});

it("keeps how the threads are listed", async () => {
  const row = (label: string) =>
    page.querySelector<HTMLElement>(`[data-row-label="${label}"]`);
  const pick = async (label: string) => {
    await press("Filter threads");
    const items = [
      ...document.querySelectorAll<HTMLElement>("[role=menuitemradio]"),
    ];
    await act(async () =>
      items.find((i) => i.textContent?.includes(label))?.click(),
    );
    await wait(100);
  };
  const reopen = async () => {
    await act(async () => root.render(null));
    await show({});
  };
  expect(status("1 sub-agent running")).toBeTruthy();
  await act(async () => row("blog")?.click());
  expect(row("Add an RSS feed")).toBeNull();
  await reopen();
  expect(row("Speed up the checkout page")).toBeTruthy();
  expect(row("Add an RSS feed")).toBeNull();

  await pick("Flat list");
  await reopen();
  expect(text()).toContain("Running · blog");
  await act(async () => row("blog")?.click());
  expect(document.body.textContent).toContain("Boards can't be opened");
});

it("takes over when an agent asks, and goes once it's answered", async () => {
  await act(() => link.setTakeover("demo", true));
  await act(() => link.runDemoEvent("permission", 1000));
  expect(text()).not.toContain("An agent needs you");
  await wait(1000);
  expect(text()).toContain("An agent needs you");
  expect(text()).toContain("pnpm add sharp && pnpm build");

  // Past the moment a new prompt takes no taps.
  await wait(1000);
  await press("Allow once");
  await wait(100);
  expect(demo().prompts).toEqual([]);
  expect(text()).not.toContain("An agent needs you");

  await wait(5000);
  const thread = demo().threads.find((t) => t.id === "demo-checkout");
  expect(thread?.state).toBe("finished");
});

it("stays out of the way with the takeover off", async () => {
  await act(() => link.runDemoEvent("question", 0));
  await wait(0);
  expect(text()).not.toContain("An agent needs you");
  expect(status("Asked a question")).toBeTruthy();
});

it("doesn't take over while that's paused", async () => {
  await act(() => link.setTakeover("demo", true));
  await act(() => link.setTakeoverPaused(true));
  await act(() => link.runDemoEvent("permission", 0));
  await wait(0);
  expect(text()).not.toContain("An agent needs you");
  expect(status("Needs permission")).toBeTruthy();
  // The computer's own setting stays.
  expect(demo().isTakeoverOn).toBe(true);
  await act(() => link.setTakeoverPaused(false));
  await act(() => link.runDemoEvent("question", 0));
  await wait(0);
  expect(text()).toContain("An agent needs you");
});

it("ends the pause when it's turned on for a computer", async () => {
  await act(() => link.setTakeoverPaused(true));
  await act(() => link.setTakeover("demo", true));
  expect(link.getState()?.isTakeoverPaused).toBe(false);
});

// The notification's button opens the app on it too, so on any screen.
it("asks for what the distraction killer needs, one after another", async () => {
  const openSystemSetting = vi.fn(async () => {});
  const cancelTakeoverAsk = vi.fn(async () => {});
  const calls = { openSystemSetting, cancelTakeoverAsk };
  const access = { ...(link.getState() as LinkState).access };
  const asked = (lockScreen: boolean, overOtherApps: boolean) =>
    show(
      {
        isTakeoverAsked: true,
        access: { ...access, lockScreen, overOtherApps },
      },
      calls,
    );
  await asked(false, false);
  expect(document.body.textContent).toContain("Full-screen permission needed");
  await press("Allow", document.body);
  expect(openSystemSetting).toHaveBeenLastCalledWith("lockScreen");
  // Back from the first page.
  await asked(true, false);
  await press("Allow", document.body);
  expect(openSystemSetting).toHaveBeenLastCalledWith("overOtherApps");
  await press("Cancel", document.body);
  expect(cancelTakeoverAsk).toHaveBeenCalled();
});

it("comes back after losing the connection", async () => {
  await act(() => link.runDemoEvent("drop", 0));
  await wait(0);
  expect(text()).toContain("Can't reach studio-laptop");
  await wait(2000);
  expect(demo().phase).toBe("connected");
});

it("plays the rest of the demo's script", async () => {
  const state = (id: string) => demo().threads.find((t) => t.id === id)?.state;
  await act(() => link.runDemoEvent("finished", 0));
  await wait(0);
  expect(state("demo-search")).toBe("finished");
  for (const [event, ended] of [
    ["failed", "failed"],
    ["usage_limit", "rate_limited"],
  ] as const) {
    await act(() => link.runDemoEvent(event, 0));
    await wait(0);
    expect(state("demo-search")).toBe(ended);
  }

  await act(() => link.runDemoEvent("question", 0));
  await wait(0);
  await act(() => link.openTakeover());
  // The page's history moves in real time, whatever the timers say.
  await act(() =>
    vi.waitFor(() => expect(text()).toContain("An agent needs you")),
  );
  // Past the moment a new prompt takes no taps.
  await wait(1000);
  await press("Decline");
  expect(demo().prompts).toEqual([]);
  await wait(5000);
  expect(state("demo-search")).toBe("finished");
});

// What only a phone can do: computers that aren't the demo.
async function show(
  state: Partial<LinkState>,
  calls: Partial<HostLink> = {},
  role: "main" | "takeover" = "main",
) {
  const whole = { ...link.getState(), ...state } as LinkState;
  await act(async () => {
    root.render(
      <UiRoot host={createStaticUiHost()}>
        <App
          link={{ ...link, ...calls, getState: () => whole }}
          role={role}
          version="0.2.0"
          isDevBuild
        />
      </UiRoot>,
    );
  });
}

const computer = (changes: Partial<ComputerLink>): ComputerLink => ({
  ...demo(),
  isDemo: false,
  ...changes,
});

const prompt = (id: string, title: string): RemotePrompt => ({
  kind: "permission",
  request: {
    id,
    threadId: "t",
    ownerThreadId: null,
    kind: "shell",
    title,
    detail: title,
  },
});

it("waits for the computer to accept", async () => {
  const cancelAdding = vi.fn(async () => {});
  const address = "192.168.1.20:4000";
  const adding = computer({ id: "new", address, name: address });
  const none = { computers: [], currentId: null };
  await show({ ...none, adding: { ...adding, phase: "connecting" } });
  expect(text()).toContain(`Connecting to ${address}…`);
  await show(
    { ...none, adding: { ...adding, name: "studio-laptop", phase: "pairing" } },
    { cancelAdding },
  );
  expect(text()).toContain("Waiting for studio-laptop to accept…");
  await press("Cancel");
  expect(cancelAdding).toHaveBeenCalled();
  const detail = "studio-laptop declined";
  await show({ ...none, adding: { ...adding, phase: "refused", detail } });
  expect(text()).toContain("studio-laptop declined");
  expect(text()).toContain("Found on your network");
});

it("says which app to update when their versions have nothing in common", async () => {
  const connect = vi.fn(async () => {});
  const old = computer({ id: "a", name: "laptop", address: "10.0.0.5:1" });
  const refused = { ...old, phase: "refused", outdated: "computer" } as const;
  await show({ computers: [refused], currentId: "a" }, { connect });
  expect(text()).toContain("Update AI Leash on your computer");
  await show(
    { computers: [{ ...refused, outdated: "phone" }], currentId: "a" },
    { connect },
  );
  expect(text()).toContain("Update AI Leash on your phone");
  await press("Try again");
  expect(connect).toHaveBeenCalledWith("10.0.0.5:1");
});

it("leaves what it can't show to the computer", async () => {
  const openTakeover = vi.fn(async () => {});
  const closeTakeover = vi.fn(async () => {});
  const calls = { openTakeover, closeTakeover };
  const request = { id: "s", threadId: "demo-search" };
  const laptop = computer({
    id: "a",
    prompts: [{ kind: "unknown", request }],
    isTakeoverOn: true,
  });
  const state = { computers: [laptop], currentId: "a" };
  await show(state, calls);
  expect(status("Answer on your computer")).toBeTruthy();
  const row = page.querySelector<HTMLElement>(
    '[data-row-label="Add search to the gallery"]',
  );
  await act(async () => row?.click());
  expect(openTakeover).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("Answer this on your computer");
  await show(state, calls, "takeover");
  expect(closeTakeover).toHaveBeenCalled();
});

it("switches between computers, and adds another", async () => {
  const showComputer = vi.fn(async () => {});
  const connect = vi.fn(async () => {});
  const laptop = computer({ id: "laptop", name: "laptop" });
  const attic = computer({
    id: "attic",
    name: "attic",
    threads: [],
    prompts: [prompt("p", "Deploy")],
  });
  const state = { computers: [laptop, attic], currentId: "laptop" };
  await show(state, { showComputer });
  expect(text()).toContain("Speed up the checkout page");
  await press("laptop, switch computer");
  await wait(100);
  const row = [...document.querySelectorAll<HTMLElement>("[role=option]")].find(
    (r) => r.dataset.rowLabel === "attic, 1 waiting for you",
  );
  await act(async () => row?.click());
  expect(showComputer).toHaveBeenCalledWith("attic");
  await wait(100);
  expect(window.location.hash).toBe("");

  await press("laptop, switch computer");
  await wait(100);
  await press("Add a computer");
  await wait(100);
  expect(text()).toContain("Found on your network");
  await show(
    {
      ...state,
      found: [{ name: "desk", address: "10.0.0.5:4000", hostId: "desk-id" }],
    },
    { connect },
  );
  const found = page.querySelector<HTMLElement>("[role=option]");
  await act(async () => found?.click());
  expect(connect).toHaveBeenCalledWith("10.0.0.5:4000");
  // Once it accepted, it's back to the threads: the new one's.
  const desk = computer({ id: "desk", name: "desk", address: "10.0.0.5:4000" });
  await show({ computers: [laptop, attic, desk], currentId: "desk" });
  await wait(100);
  expect(text()).not.toContain("Found on your network");
  expect(text()).toContain("desk");
});

it("finds only computers it doesn't have yet", async () => {
  const laptop = computer({ id: "a", hostId: "laptop-id", name: "laptop" });
  const state = { computers: [laptop], currentId: "a" };
  const rows = () =>
    [...page.querySelectorAll<HTMLElement>("[role=option]")].map(
      (r) => r.dataset.rowLabel,
    );
  // It goes by another name and address now.
  const same = { name: "moved", address: "10.0.0.9:1", hostId: "laptop-id" };
  await act(async () => {
    window.location.hash = "connect";
  });
  await show({
    ...state,
    found: [
      same,
      { name: "laptop", address: "10.0.0.5:4000", hostId: "other-id" },
      // Too old to say which it is.
      { name: "old", address: "10.0.0.6:4000", hostId: null },
    ],
  });
  expect(rows()).toEqual(["laptop", "old"]);

  await show({ ...state, found: [same] });
  expect(rows()).toEqual([]);
  expect(text()).toContain("Looking for computers");
  // Removed from the phone, it's one to find again.
  await show({ computers: [], currentId: null, found: [same] });
  expect(rows()).toEqual(["moved"]);
});

it("goes through every computer's prompts, the current one's first", async () => {
  const send = vi.fn(async () => {});
  const closeTakeover = vi.fn(async () => {});
  const calls = { send, closeTakeover };
  const laptop = computer({
    id: "laptop",
    name: "laptop",
    prompts: [prompt("a", "Build")],
    isTakeoverOn: true,
  });
  const attic = computer({
    id: "attic",
    name: "attic",
    prompts: [prompt("b", "Deploy")],
  });
  const computers = [laptop, attic];
  // Only the current one, when the other doesn't take over.
  await show({ computers, currentId: "laptop" }, calls, "takeover");
  expect(text()).toContain("Build");
  expect(text()).not.toContain("1 of 2");
  // A notification from the other one is tapped: that one waits its turn.
  await show({ computers, currentId: "attic" }, calls, "takeover");
  expect(text()).toContain("1 of 2 · laptop");
  // Paused, only the one it was opened for.
  const paused = { computers, currentId: "attic", isTakeoverPaused: true };
  await show(paused, calls, "takeover");
  expect(text()).not.toContain("1 of 2");
  await show({ computers, currentId: "laptop" }, calls, "takeover");
  await show({ computers, currentId: "attic" }, calls, "takeover");
  await wait(1000);
  await press("Allow once");
  expect(send).toHaveBeenCalledWith("laptop", {
    type: "answer_permission",
    requestId: "a",
    approved: true,
  });
  const answered = [{ ...laptop, prompts: [] }, attic];
  await show({ computers: answered, currentId: "attic" }, calls, "takeover");
  expect(text()).toContain("Deploy");
  expect(closeTakeover).not.toHaveBeenCalled();
  await show(
    { computers: answered.map((c) => ({ ...c, prompts: [] })) },
    calls,
    "takeover",
  );
  expect(closeTakeover).toHaveBeenCalled();
});

const RELEASES_PAGE =
  "https://github.com/patheticGeek/ai-leash/releases?q=android&expanded=true";

// The app as it opens on `hash`, with GitHub's answer; returns what's opened.
async function openApp(
  answer: () => Promise<Response>,
  { hash = "settings", isDevBuild = false } = {},
) {
  vi.stubGlobal("fetch", vi.fn(answer));
  const openExternal = vi.fn();
  await act(async () => {
    window.location.hash = hash;
    root.render(
      <UiRoot host={createStaticUiHost({ openExternal })}>
        <App link={link} role="main" version="0.2.2" isDevBuild={isDevBuild} />
      </UiRoot>,
    );
  });
  await wait(0);
  return openExternal;
}
const openSettings = (answer: () => Promise<Response>) => openApp(answer);

const DAY = 24 * 60 * 60 * 1000;

const release = (tag_name: string, file: string, daysAgo = 0) => ({
  tag_name,
  draft: false,
  prerelease: false,
  published_at: new Date(Date.now() - daysAgo * DAY).toISOString(),
  assets: [{ name: file, browser_download_url: `https://example.com/${file}` }],
});

it("says when a newer version is out, and downloads it", async () => {
  const opened = await openSettings(async () =>
    Response.json([
      release("desktop-v0.2.2001", "app.deb"),
      release("android-v0.2.5", "app.apk"),
      release("android-v0.2.2", "old.apk"),
    ]),
  );
  expect(text()).toContain("0.2.2 · Update available: 0.2.5");
  await press("Download latest");
  expect(opened).toHaveBeenCalledWith("https://example.com/app.apk");
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("has no update when it's the newest", async () => {
  await openSettings(async () =>
    Response.json([release("android-v0.2.2", "app.apk")]),
  );
  expect(text()).toContain("0.2.2");
  expect(text()).not.toContain("Update available");
});

it("opens the releases page when GitHub doesn't answer", async () => {
  let opened = await openSettings(
    async () => new Response("", { status: 403 }),
  );
  expect(text()).not.toContain("Update available");
  await press("Download latest");
  await wait(0);
  expect(opened).toHaveBeenCalledWith(RELEASES_PAGE);

  await act(async () => root.render(null));
  opened = await openSettings(() => Promise.reject(new Error("offline")));
  await press("Download latest");
  await wait(0);
  expect(opened).toHaveBeenCalledWith(RELEASES_PAGE);
});

const behind =
  (...daysAgo: number[]) =>
  async () =>
    Response.json(
      daysAgo.map((days, i) =>
        release(`android-v0.2.${3 + i}`, `app-${i}.apk`, days),
      ),
    );

it("shows a banner on the home screen two versions behind", async () => {
  const opened = await openApp(behind(2, 1), { hash: "" });
  expect(text()).toContain("0.2.4 is available");
  await press("Update");
  expect(opened).toHaveBeenCalledWith("https://example.com/app-1.apk");
});

it("reminds after two weeks, until the app opens again", async () => {
  await openApp(behind(15), { hash: "" });
  expect(dialog()?.textContent).toContain(
    "You're 1 version behind on updates. In 6 days, this version stops",
  );
  await press("Later", dialog() ?? page);
  expect(dialog()).toBeNull();
  // The banner stays.
  expect(text()).toContain("0.2.3 is available");
});

it("can't be used three weeks behind, even offline", async () => {
  await openApp(behind(22, 2), { hash: "" });
  expect(text()).toContain("You're 2 versions and 22 days behind on updates.");
  expect(text()).not.toContain("Settings");

  // Opened again the same day: what it found is kept, and not looked up.
  await act(async () => root.render(null));
  await openApp(() => Promise.reject(new Error("offline")), { hash: "" });
  expect(fetch).not.toHaveBeenCalled();
  expect(text()).toContain("Update AI Leash to keep using it");
});

it("never looks in a build from source, and previews instead", async () => {
  await openApp(behind(30), { isDevBuild: true });
  expect(fetch).not.toHaveBeenCalled();
  expect(text()).toContain("Dev");
  await press("Show: Update required");
  expect(text()).toContain("Update AI Leash to keep using it");
  await press("End preview");
  await press("Show: Update reminder");
  expect(dialog()?.textContent).toContain("Update AI Leash");
  await press("Later", dialog() ?? page);
  expect(dialog()).toBeNull();
});
