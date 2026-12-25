import type { RemotePrompt } from "@ai-leash/core/remote";
import { createStaticUiHost } from "@ai-leash/ui/host";
import { UiRoot } from "@ai-leash/ui/shell";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "./App";
import {
  changeDevicePreferences,
  importOldPreferences,
  readDevicePreferences,
} from "./devicePreferences";
import { createThreadHosts, type ThreadHosts } from "./host/threadHosts";
import { createBrowserLink } from "./link/browserLink";
import type { ComputerLink, HostLink, LinkState } from "./link/hostLink";

// The whole app against the demo's script, without a phone.

let link: HostLink;
let hosts: ThreadHosts;
let root: Root;
let page: HTMLElement;

/** A closed sheet keeps what's in it, which nobody can see or press. */
const isShown = (element: Element) => !element.closest("dialog:not([open])");
const text = () => {
  const shown = page.cloneNode(true) as HTMLElement;
  for (const closed of shown.querySelectorAll("dialog:not([open])")) {
    closed.remove();
  }
  return shown.textContent ?? "";
};
const demo = () => link.getState()?.computers[0] as ComputerLink;
const press = (label: string, within: HTMLElement = page) =>
  act(async () => {
    const buttons = [...within.querySelectorAll<HTMLElement>("button")];
    const button = buttons.find(
      (b) =>
        (b.getAttribute("aria-label") ?? b.textContent) === label && isShown(b),
    );
    if (!button) throw new Error(`No button "${label}" in: ${text()}`);
    button.click();
  });
const switchNamed = (label: string) => {
  const found = [
    ...page.querySelectorAll<HTMLInputElement>('input[role="switch"]'),
  ].find((input) => input.labels?.[0]?.textContent === label);
  if (!found) throw new Error(`No switch "${label}" in: ${text()}`);
  return found;
};
const dialog = () => document.querySelector<HTMLElement>("dialog[open]");
const status = (label: string) => page.querySelector(`[aria-label="${label}"]`);
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

// happy-dom lays nothing out: without a height a transcript renders no rows.
Object.defineProperty(HTMLElement.prototype, "clientHeight", {
  configurable: true,
  get(this: HTMLElement) {
    return this.getAttribute("aria-label") === "Transcript"
      ? window.innerHeight
      : 0;
  },
});

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  window.location.hash = "";
  localStorage.clear();
  link = createBrowserLink();
  hosts = createThreadHosts(link);
  page = document.body.appendChild(document.createElement("div"));
  root = createRoot(page);
  await act(async () => {
    root.render(
      <UiRoot host={createStaticUiHost()}>
        <App
          link={link}
          hosts={hosts}
          role="main"
          version="0.2.0"
          commit="abc1234"
          appId="dev.patheticgeek.aileash"
          isDevBuild
        />
      </UiRoot>,
    );
  });
  await press("Try the demo");
  await wait(0);
});

afterEach(async () => {
  await act(async () => root.unmount());
  hosts.close();
  page.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("lists the computer's threads", () => {
  expect(text()).toContain("studio-laptop");
  expect(text()).toContain("Speed up the checkout page");
});

it("keeps how the threads are listed", async () => {
  const row = (label: string) =>
    page.querySelector<HTMLElement>(`[data-row-label="${label}"]`);
  const pick = async (label: string) => {
    await openPicker("Filter the nav panel");
    await tap(label, dialog() as HTMLElement);
    await act(async () => window.history.back());
    await eventually(() => expect(dialog()).toBeNull());
  };
  const reopen = async () => {
    await act(async () => root.render(null));
    await show({});
  };
  expect(status("1 sub-agent running")).toBeTruthy();
  await press("Collapse project", row("blog") as HTMLElement);
  expect(row("Add an RSS feed")).toBeNull();
  await reopen();
  expect(row("Speed up the checkout page")).toBeTruthy();
  expect(row("Add an RSS feed")).toBeNull();

  await pick("Flat list");
  await reopen();
  // Every thread has its project and its branch on a second line.
  expect(row("Add an RSS feed")?.textContent).toContain("blog");
  expect(row("Fix the flaky upload test")?.textContent).toContain(
    "studiotask/9-flaky-upload-test",
  );
  await act(async () => row("blog")?.click());
  expect(window.location.hash).toBe("#board?project=demo-blog");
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

const tap = (label: string, within: ParentNode = document) =>
  act(async () => {
    const row = within.querySelector<HTMLElement>(
      `[data-row-label="${label}"]`,
    );
    if (!row) throw new Error(`No row "${label}" in: ${text()}`);
    row.click();
  });
// The page's history moves in real time, whatever the timers say.
// React renders only as an `act` ends, so each look has its own.
const eventually = (check: () => void) =>
  vi.waitFor(async () => {
    await act(() => vi.advanceTimersByTimeAsync(0));
    check();
  });
const sees = (words: string) =>
  eventually(() => expect(text()).toContain(words));

/** Any thread's screen, whose name the list has too. */
const isOpen = () =>
  eventually(() =>
    expect(page.querySelector('button[aria-label="Back"]')).toBeTruthy(),
  );
const box = () => page.querySelector("textarea");
const type = (words: string, into = box()) =>
  act(async () => {
    if (!into) throw new Error(`No message box in: ${text()}`);
    into.focus();
    // As a key does: React listens for the element's own setter.
    const { set } = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    ) as PropertyDescriptor;
    set?.call(into, words);
    into.dispatchEvent(new Event("input", { bubbles: true }));
  });
const say = async (words: string, button = "Send") => {
  await type(words);
  await press(button);
};
const DEMO_REPLY = "there's no agent to read that";

it("reads a thread, live", async () => {
  await tap("Speed up the checkout page");
  await sees("Running for");
  expect(box()).toBeTruthy();
  await sees("Do that. Have someone check the cart");
  // The page before it came by itself.
  await sees("The checkout page feels slow.");
  expect(text()).toContain("Working for");
  expect(text()).not.toContain("The build makes the copies now.");
  await wait(5000);
  expect(text()).toContain("The build makes the copies now.");

  await act(() => link.runDemoEvent("permission", 0));
  await wait(1000);
  expect(text()).toContain("pnpm add sharp && pnpm build");
  // In the message box's place.
  expect(box()).toBeNull();
  await press("Allow once");
  // Its turn ends.
  await wait(6000);
  expect(text()).toContain("is interactive after 1.4 s");
  expect(text()).not.toContain("Working for");

  await press("Back");
  await sees("Projects");
});

it("opens a thread's sub-agents and side threads", async () => {
  await tap("Speed up the checkout page");
  await sees("· 2 sub-agents");
  await openPicker("Tools");
  await tap("What does decoding=async do?");
  await sees("before it has decoded the photo");
  expect(text()).toContain("Side thread");
  // Not to the sheet.
  await press("Back");
  await sees("· 2 sub-agents");
  expect(dialog()).toBeNull();

  await openPicker("Tools");
  expect(dialog()?.textContent).toMatch(/Running for \w+ · opus \(high\)/);
  await tap("Check the cart's photos, Running");
  await sees("opus (high) · Running for");
  expect(text()).toContain("Working for");
});

it("keeps what it read of a thread while there's no connection", async () => {
  await tap("Fix the flaky upload test");
  await sees("It waited 50 ms for three uploads");
  await act(() => link.runDemoEvent("drop", 0));
  await wait(0);
  expect(text()).toContain("Can't reach studio-laptop");
  expect(text()).toContain("It waited 50 ms for three uploads");
  await wait(2000);
  expect(text()).not.toContain("Can't reach studio-laptop");
  expect(text()).toContain("It waited 50 ms for three uploads");
});

it("sends a message, and queues those written while a turn runs", async () => {
  await tap("Fix the flaky upload test");
  await sees("It waited 50 ms for three uploads");
  await say("Is it fast?");
  await sees("Is it fast?");
  expect(box()?.value).toBe("");
  await sees("Working for");
  await say("And on Windows?", "Queue");
  await say("Thanks", "Queue");
  await sees("2 queued");
  await wait(20_000);
  // Each got its own reply, in order.
  expect(text().split(DEMO_REPLY).length - 1).toBe(3);
  expect(text().indexOf("And on Windows?")).toBeLessThan(
    text().indexOf("Thanks"),
  );
  expect(text()).not.toContain("Working for");
});

it("stops a turn, and changes what waits for it", async () => {
  await tap("Speed up the checkout page");
  await sees("Working for");
  await say("Later", "Queue");
  await openStrip("1 queued");
  await tap("Later", dialog() as HTMLElement);
  await eventually(() =>
    expect(dialog()?.querySelector("textarea")).toBeTruthy(),
  );
  await type("Much later", dialog()?.querySelector("textarea"));
  await press("Save", dialog() as HTMLElement);
  // Which is a step back, to the list.
  await eventually(() => expect(window.location.hash).toMatch(/sheet=queue$/));
  await asked("Much later");
  await act(async () => window.history.back());
  await eventually(() => expect(dialog()).toBeNull());
  await press("Stop");
  await wait(2000);
  expect(text()).not.toContain("Working for");
  // It stays until it's sent.
  expect(text()).not.toContain(DEMO_REPLY);
  await openStrip("1 queued");
  await asked("Much later");
  await press("Send now", dialog() as HTMLElement);
  await eventually(() => expect(dialog()).toBeNull());
  await wait(8000);
  expect(text()).toContain(DEMO_REPLY);
});

it("runs the app's own commands instead of sending them", async () => {
  await tap("Which image format is smallest?");
  await sees("WebP opens in more places");
  await say("!ls");
  await sees("1 tool used");
  await say("/clear");
  await sees("No messages yet");
  await say("Hello");
  await sees("Working for");
  await say("/clear", "Queue");
  await sees("/clear runs once the agent has finished this turn.");
  expect(box()?.value).toBe("/clear");
});

it("picks who answers, and Back is to the options", async () => {
  await tap("Fix the flaky upload test");
  await sees("Opus · Medium");
  await openPicker(OPTIONS);
  await tap("Model: Opus · Claude Code");
  await asked("gemma3:12b");
  await tap("gemma3:12b");
  await eventually(() =>
    expect(window.location.hash).toContain("sheet=options"),
  );
  await asked("gemma3:12b");
  await act(async () => window.history.back());
  await eventually(() => expect(dialog()).toBeNull());
  expect(status("gemma3:12b. Message options")).toBeTruthy();
  expect(status("Permission: Ask first")).toBeTruthy();
});

it("keeps a draft until it's sent, and gives back what wasn't", async () => {
  await tap("Fix the flaky upload test");
  await sees("It waited 50 ms for three uploads");
  await type("Half a thought");
  await press("Back");
  await sees("Projects");
  await tap("Fix the flaky upload test");
  await eventually(() => expect(box()?.value).toBe("Half a thought"));
  vi.spyOn(link, "send").mockRejectedValueOnce(new Error("gone"));
  await press("Send");
  await sees("Not connected to studio-laptop");
  expect(box()?.value).toBe("Half a thought");
});

it("shares what's written with the computer, whichever wrote it last", async () => {
  const { api } = hosts.of("demo");
  await tap("Fix the flaky upload test");
  await sees("It waited 50 ms for three uploads");
  const threadId = new URLSearchParams(window.location.hash.split("?")[1]).get(
    "id",
  ) as string;
  const of = { threadId };
  await type("Half a thought");
  await wait(1000);
  expect((await api.drafts.get(of))?.text).toBe("Half a thought");
  // As the computer's window does.
  const updatedAt = Date.now() + 1;
  await act(() =>
    api.drafts.set(of, { text: "Finished there", attachments: [], updatedAt }),
  );
  await eventually(() => expect(box()?.value).toBe("Finished there"));
});

it("sends files of the phone's with a message", async () => {
  await tap("Fix the flaky upload test");
  await sees("It waited 50 ms for three uploads");
  const picked = [new File(["a,b"], "times.csv", { type: "text/csv" })];
  vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(function (
    this: HTMLInputElement,
  ) {
    Object.defineProperty(this, "files", { value: picked });
    this.dispatchEvent(new Event("change"));
  });
  await press("Attach");
  await eventually(() => expect(dialog()).toBeTruthy());
  await tap("Files on this phone");
  await eventually(() => expect(status("Remove times.csv")).toBeTruthy());
  await eventually(() => expect(dialog()).toBeNull());
  await press("Send");
  await sees("Working for");
  expect(text()).toContain("times.csv");
  // Only which project it was in.
  expect(JSON.stringify(localStorage)).not.toContain("times.csv");
});

const pressAttach = async (row: string) => {
  await press("Attach");
  await eventually(() => expect(dialog()).toBeTruthy());
  await tap(row);
};

it("sends a photo taken with the phone's camera", async () => {
  await tap("Fix the flaky upload test");
  await sees("It waited 50 ms for three uploads");
  const takePhoto = vi.spyOn(link, "takePhoto");
  takePhoto.mockResolvedValueOnce(null);
  await pressAttach("Take a photo");
  await eventually(() => expect(dialog()).toBeNull());
  expect(text()).not.toContain("photo-1.jpg");

  takePhoto.mockRejectedValueOnce("This phone has no camera app.");
  await pressAttach("Take a photo");
  await sees("Couldn't take a photo: This phone has no camera app.");

  takePhoto.mockResolvedValueOnce(new File(["jpg"], "photo-1.jpg"));
  await pressAttach("Take a photo");
  await sees("photo-1.jpg");
  await press("Send");
  await sees("Working for");
  expect(text()).toContain("photo-1.jpg");
});

const newThreadIn = async (project: string) => {
  await press(`New thread in ${project}`);
  await sees("What should the agent work on?");
};
const OPTIONS = "Opus · Medium. Message options";
/** What waits by the message box: a row with what it is, whose sheet has the
 * rest. */
const openStrip = async (label: string) => {
  const find = () =>
    [...page.querySelectorAll<HTMLElement>("button")].find((b) =>
      b.textContent?.startsWith(label),
    );
  await eventually(() => expect(find()).toBeTruthy());
  await act(async () => find()?.click());
  await eventually(() => expect(dialog()).toBeTruthy());
};
const hasRow = (label: string) =>
  page.querySelector(`[data-row-label="${label}"]`);
const openPickerOf = async (row: string) => {
  await tap(row, page);
  await eventually(() => expect(dialog()).toBeTruthy());
};
const openPicker = async (label: string) => {
  await press(label);
  await eventually(() => expect(dialog()).toBeTruthy());
};

it("starts a thread, and opens it live", async () => {
  const before = demo().threads.length;
  await newThreadIn("studio");
  expect(hasRow("Project: studio")).toBeTruthy();
  await sees("primary");
  await say("Add a dark theme");
  await sees("Working for");
  expect(text()).toContain("Add a dark theme");
  expect(demo().threads).toHaveLength(before + 1);
  await wait(8000);
  expect(text()).toContain(DEMO_REPLY);
  // Its message box is that of any thread.
  await say("And a light one?");
  await sees("Working for");
  // Back is to where it was started from, and nothing is left for the next.
  await press("Back");
  await sees("Projects");
  await press("New thread");
  await sees("What should the agent work on?");
  expect(box()?.value).toBe("");
});

it("keeps the phone's own preferences in one place", async () => {
  const change = (preferences: object) =>
    act(async () => changeDevicePreferences(preferences));
  localStorage.setItem("diff-source", "all");
  localStorage.setItem("threads-view", JSON.stringify({ layout: "flat" }));
  localStorage.setItem("boards-view", "{}");
  importOldPreferences();
  const { threadsView, showNewThreadHints } = readDevicePreferences();
  expect(threadsView).toEqual({ layout: "flat" });
  expect(showNewThreadHints).toBe(true);
  expect(localStorage.getItem("threads-view")).toBeNull();
  await change({ showNewThreadHints: false });

  await press("Settings");
  await sees("On this phone");
  await tap("Max message box height");
  await eventually(() => expect(dialog()).toBeTruthy());
  await tap("8 lines");
  await eventually(() => expect(dialog()).toBeNull());
  expect(text()).toContain("8 lines");
  expect(readDevicePreferences()).toMatchObject({
    threadsView: { layout: "flat" },
    showNewThreadHints: false,
    composerMaxRows: 8,
  });
});

it("shows another computer's settings without Home showing it", async () => {
  const laptop = computer({ id: "laptop", name: "laptop", isEncrypted: true });
  const attic = computer({
    id: "attic",
    name: "attic",
    access: { level: "read" },
  });
  const sends = { finished: false, failed: true, usageLimit: true };
  const prompts = true;
  const loadLaptop = vi.spyOn(hosts.of("laptop"), "loadSends");
  loadLaptop.mockResolvedValue({ ...sends, finished: true, prompts });
  const loadAttic = vi.spyOn(hosts.of("attic"), "loadSends");
  loadAttic.mockResolvedValue({ ...sends, prompts });
  const quotas = async (of: string, agentId: string, agentLabel: string) => {
    const [quota] = await hosts.of("demo").api.usage.listQuotas();
    const { usage } = hosts.of(of).api;
    const list = vi.spyOn(usage, "listQuotas");
    list.mockResolvedValue([{ ...quota, agentId, agentLabel }]);
  };
  await quotas("laptop", "claude", "Claude Code");
  await quotas("attic", "codex", "Codex");
  const showComputer = vi.fn(async () => {});
  const removeComputer = vi.fn(async () => {});
  const calls = { showComputer, removeComputer };
  const both = { computers: [laptop, attic], currentId: "laptop" };
  await show(both, calls);
  await press("Settings");
  await sees("Connected · encrypted · Home shows it");
  await sees("Needs you, finished, failed, usage limit. Chosen on laptop");
  await sees("Claude Code");

  await openPicker(
    "Computer: laptop, Read & write, Connected · encrypted · Home shows it",
  );
  await tap("attic", dialog() as HTMLElement);
  await sees("On attic");
  expect(window.location.hash).toBe("#settings?computer=attic");
  await sees("Needs you, failed, usage limit. Chosen on attic");
  await sees("Codex");
  expect(text()).not.toContain("Claude Code");
  expect(text()).toContain("This phone can only read.");
  expect(showComputer).not.toHaveBeenCalled();

  // Removed, Home's shows again.
  await openPicker("Computer: attic, Read, Connected");
  await press("Remove attic", dialog() as HTMLElement);
  await press("Remove", document.body);
  expect(removeComputer).toHaveBeenCalledWith("attic");
  await show({ ...both, computers: [laptop] }, calls);
  await sees("On laptop");
  await act(async () => window.history.back());
  await eventually(() => expect(dialog()).toBeNull());
  // One step, whatever was looked at.
  await press("Back");
  await eventually(() => expect(window.location.hash).toBe(""));
});

it("leaves the settings with the last computer", async () => {
  await press("Settings");
  await sees("On this phone");
  await openPicker(
    "Computer: studio-laptop (demo), Read & write, Connected · Home shows it",
  );
  await press("Remove studio-laptop (demo)", dialog() as HTMLElement);
  await press("Remove", document.body);
  await eventually(() => expect(window.location.hash).toBe(""));
  expect(text()).toContain("Try the demo");
});

it("begins with the project of the thread last looked at", async () => {
  await tap("Add an RSS feed");
  await isOpen();
  await press("Back");
  await sees("Projects");
  await press("New thread");
  await eventually(() => expect(hasRow("Project: blog")).toBeTruthy());
  // It doesn't use git.
  expect(text()).not.toContain("primary");
});

it("keeps what's written for a new thread, and what's picked", async () => {
  await newThreadIn("studio");
  await sees("primary");
  await type("Half a thought");
  await openPicker("Worktree: primary");
  await tap("task-12");
  await eventually(() => expect(dialog()).toBeNull());
  await press("Back");
  await sees("Projects");
  await press("New thread");
  await eventually(() => expect(box()?.value).toBe("Half a thought"));
  await sees("task-12");
  // A worktree is one project's.
  await openPickerOf("Project: studio");
  await tap("blog");
  await eventually(() => expect(dialog()).toBeNull());
  await eventually(() => expect(hasRow("Project: blog")).toBeTruthy());
  expect(box()?.value).toBe("Half a thought");
  expect(text()).not.toContain("task-12");
});

it("keeps the message when the thread couldn't start, and sends the same again", async () => {
  await newThreadIn("studio");
  await sees("primary");
  const api = hosts.of("demo").api.newThread;
  const start = vi.spyOn(api, "start");
  const lost = Object.assign(new Error("The connection was lost."), {
    code: "connection_lost",
  });
  start.mockRejectedValueOnce(lost).mockRejectedValueOnce(new Error("No room"));
  await say("Add a dark theme");
  await sees("Sending it again won't start it twice.");
  expect(box()?.value).toBe("Add a dark theme");
  await press("Send");
  await sees("No room");
  await press("Send");
  await sees("Working for");
  const [first, second, third] = start.mock.calls.map(([t]) => t.threadId);
  expect(second).toBe(first);
  // That one was refused.
  expect(third).not.toBe(first);
  expect(demo().threads.map((t) => t.id)).toContain(third);
});

it("opens the thread by itself when only the answer was lost", async () => {
  await newThreadIn("studio");
  await sees("primary");
  const api = hosts.of("demo").api.newThread;
  const { start } = api;
  vi.spyOn(api, "start").mockImplementationOnce(async (thread) => {
    await start(thread);
    throw Object.assign(new Error("No answer."), { code: "timeout" });
  });
  await say("Add a dark theme");
  await sees("Working for");
  expect(text()).not.toContain("What should the agent work on?");
});

it("runs a new thread's local commands itself", async () => {
  const before = demo().threads.length;
  await newThreadIn("studio");
  await sees("primary");
  await say("/model");
  await eventually(() => expect(dialog()?.textContent).toContain("gemma3:12b"));
  await tap("gemma3:12b");
  await sees("gemma3:12b");
  expect(box()?.value).toBe("");
  expect(demo().threads).toHaveLength(before);
});

it("finds a thread, and Back is home", async () => {
  await press("Search");
  await eventually(() => expect(dialog()).toBeTruthy());
  await tap("Fix the flaky upload test", dialog() as HTMLElement);
  await sees("It waited 50 ms for three uploads");
  await press("Back");
  await sees("Projects");
  expect(dialog()).toBeNull();
});

const hold = async (label: string) => {
  const row = page.querySelector<HTMLElement>(`[data-row-label="${label}"]`);
  if (!row) throw new Error(`No row "${label}" in: ${text()}`);
  const event = { bubbles: true, cancelable: true, button: 2 };
  await act(async () => {
    row.dispatchEvent(new MouseEvent("contextmenu", event));
  });
  await eventually(() => expect(dialog()?.textContent).toContain(label));
};
const toastButtons = () =>
  [...document.querySelectorAll<HTMLElement>("[data-toast-id] button")].map(
    (b) => b.getAttribute("aria-label") ?? b.textContent,
  );
const isListed = (label: string) =>
  page.querySelector(`[data-row-label="${label}"]`) !== null;
const typeName = (name: string) =>
  act(async () => {
    const field = dialog()?.querySelector("input");
    if (!field) throw new Error("No name to type");
    const { set } = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    ) as PropertyDescriptor;
    set?.call(field, name);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const asked = (words: string) =>
  eventually(() => expect(dialog()?.textContent).toContain(words));
const isHome = () =>
  eventually(() => {
    expect(window.location.hash).toBe("");
    expect(text()).toContain("Projects");
  });

it("finds a project's board, and Back is home", async () => {
  await press("Search");
  await eventually(() => expect(dialog()).toBeTruthy());
  await tap("blog Board", dialog() as HTMLElement);
  await eventually(() =>
    expect(window.location.hash).toBe("#board?project=demo-blog"),
  );
  await press("Back");
  await isHome();
});

it("mentions a thread in the message that was written last", async () => {
  const mention = async (label: string) => {
    await hold(label);
    await tap("Mention in thread", dialog() as HTMLElement);
    await eventually(() => expect(box()).toBeTruthy());
  };
  await tap("Add an RSS feed");
  await isOpen();
  await press("Back");
  await isHome();
  await mention("Fix the flaky upload test");
  expect(window.location.hash).toContain("id=demo-feed");
  await eventually(() => expect(box()?.value).toBe("@thread:demo-tes "));
  await press("Back");
  await isHome();
  // Not in its own: a new one's, in its project.
  await mention("Add an RSS feed");
  expect(window.location.hash).toBe("#new-thread");
  await eventually(() => expect(box()?.value).toBe("@thread:demo-fee "));
  expect(text()).toContain("blog");
});

it("removes a project once that's confirmed", async () => {
  await eventually(() =>
    expect(
      page.querySelector('[data-row-label="studio"] img[src^="blob:"]'),
    ).toBeTruthy(),
  );
  await hold("studio");
  await tap("Remove project", dialog() as HTMLElement);
  await eventually(() =>
    expect(document.body.textContent).toContain("Remove project?"),
  );
  expect(document.body.textContent).toMatch(/its board and its \d+ threads/);
  expect(isListed("Fix the flaky upload test")).toBe(true);
  await press("Remove project", dialog() as HTMLElement);
  await eventually(() => expect(isListed("studio")).toBe(false));
  await isHome();
  expect(isListed("Fix the flaky upload test")).toBe(false);
  expect(isListed("blog")).toBe(true);
});

it("renames a thread from the list, and from its own screen", async () => {
  await hold("Fix the flaky upload test");
  await tap("Rename", dialog() as HTMLElement);
  await asked("Rename thread");
  await typeName("Steady uploads");
  await press("Rename", dialog() as HTMLElement);
  await isHome();
  await eventually(() => expect(isListed("Steady uploads")).toBe(true));
  expect(isListed("Fix the flaky upload test")).toBe(false);

  await tap("Steady uploads");
  await sees("It waited 50 ms for three uploads");
  await openPicker("Thread options");
  await tap("Rename", dialog() as HTMLElement);
  await asked("Rename thread");
  const { threadActions } = hosts.of("demo").api;
  vi.spyOn(threadActions, "rename").mockRejectedValueOnce(new Error("No room"));
  await typeName("Uploads");
  await press("Rename", dialog() as HTMLElement);
  await asked("No room");
  await press("Rename", dialog() as HTMLElement);
  await eventually(() => expect(dialog()).toBeNull());
  await sees("Uploads");
  expect(text()).not.toContain("Steady uploads");
});

it("marks a thread as done, and takes that back", async () => {
  await tap("Update the image library");
  await isOpen();
  await openPicker("Thread options");
  await tap("Mark as done", dialog() as HTMLElement);
  await isHome();
  await eventually(() =>
    expect(isListed("Update the image library")).toBe(false),
  );
  await eventually(() => expect(toastButtons()).toContain("Undo"));
  await press("Undo", document.body);
  await eventually(() =>
    expect(isListed("Update the image library")).toBe(true),
  );
});

it("opens a done thread from the Done group, and marks it as not done", async () => {
  expect(isListed("Add a dark theme")).toBe(false);
  await tap("Done");
  await tap("Add a dark theme");
  await sees("The site now goes dark when the phone does.");
  await openPicker("Thread options");
  await tap("Mark as not done", dialog() as HTMLElement);
  await eventually(() => expect(dialog()).toBeNull());
  await press("Back");
  await isHome();
  // It was the only one.
  await eventually(() => expect(isListed("Done")).toBe(false));
  expect(isListed("Add a dark theme")).toBe(true);
});

it("moves a thread that's done under Done", async () => {
  await tap("Done");
  await eventually(() => expect(isListed("Add a dark theme")).toBe(true));
  await hold("Update the image library");
  await tap("Mark as done", dialog() as HTMLElement);
  await isHome();
  const names = () =>
    [
      ...page.querySelectorAll<HTMLElement>(
        '[aria-label="Done"] [data-row-label]',
      ),
    ].map((row) => row.dataset.rowLabel);
  await eventually(() =>
    expect(names()).toEqual([
      "Done",
      "Update the image library",
      "Add a dark theme",
    ]),
  );
  await hold("Update the image library");
  await tap("Mark as not done", dialog() as HTMLElement);
  await eventually(() => expect(names()).toEqual(["Done", "Add a dark theme"]));
});

it("finds a done thread", async () => {
  await press("Search");
  await eventually(() => expect(dialog()).not.toBeNull());
  expect(dialog()?.textContent).not.toContain("Add a dark theme");
  await typeName("dark");
  await asked("Add a dark theme");
  await tap("Add a dark theme", dialog() as HTMLElement);
  await sees("The site now goes dark when the phone does.");
});

it("asks before finishing a task loses work", async () => {
  await hold("Speed up the checkout page");
  await tap("Mark as done", dialog() as HTMLElement);
  await asked("Finish Task 12 with uncommitted changes?");
  expect(isListed("Speed up the checkout page")).toBe(true);
  await press("Remove worktree", dialog() as HTMLElement);
  await isHome();
  await eventually(() =>
    expect(isListed("Speed up the checkout page")).toBe(false),
  );
  // Its worktree wouldn't come back.
  await eventually(() => expect(toastButtons()).toHaveLength(1));
  expect(document.body.textContent).toContain("is done.");
  expect(toastButtons()).not.toContain("Undo");
});

it("deletes a thread once that's confirmed", async () => {
  await hold("Fix the flaky upload test");
  await tap("Delete thread", dialog() as HTMLElement);
  await asked("Delete thread?");
  await press("Cancel", dialog() as HTMLElement);
  await isHome();
  await eventually(() => expect(dialog()).toBeNull());
  await tap("Fix the flaky upload test");
  await sees("It waited 50 ms for three uploads");
  await openPicker("Thread options");
  await tap("Delete thread", dialog() as HTMLElement);
  await asked("Delete thread?");
  await press("Delete", dialog() as HTMLElement);
  await isHome();
  await eventually(() =>
    expect(isListed("Fix the flaky upload test")).toBe(false),
  );
});

it("opens a side thread, and Back is to its main thread", async () => {
  await hold("Fix the flaky upload test");
  await tap("New side thread", dialog() as HTMLElement);
  await sees("Ask a quick side question");
  await say("Why 50 ms?");
  await sees("Working for");
  await wait(8000);
  expect(text()).toContain(DEMO_REPLY);
  await press("Back");
  await sees("It waited 50 ms for three uploads");
  await openPicker("Tools");
  await eventually(() => expect(dialog()?.textContent).toContain("Why 50 ms?"));
});

/** As holding a word and dragging the selection's ends does. */
const select = (words: string) =>
  act(async () => {
    // Not what's quoted in the message box already.
    const shown = page.querySelectorAll('[aria-label="Transcript"] *');
    const element = [...shown].findLast((e) => e.textContent?.includes(words));
    if (!element) throw new Error(`No "${words}" in: ${text()}`);
    const range = document.createRange();
    range.selectNodeContents(element);
    document.getSelection()?.removeAllRanges();
    document.getSelection()?.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
  });

it("quotes into a thread's message, and into its side thread", async () => {
  await tap("Fix the flaky upload test");
  await sees("It waited 50 ms for three uploads");
  await select("It waited 50 ms for three uploads");
  await press("Quote");
  await eventually(() => expect(box()?.value).toMatch(/^> .*It waited 50 ms/s));

  await select("It waited 50 ms for three uploads");
  await press("Side thread");
  await sees("Ask a quick side question");
  await eventually(() => expect(box()?.value).toMatch(/^> .*It waited 50 ms/s));
  const side = window.location.hash;
  // One of its own can't have any.
  await say("Why?");
  await sees("Working for");
  await wait(8000);
  await select(DEMO_REPLY);
  expect(status("Selected text")?.textContent).toBe("Quote");

  // The next goes to the same one.
  await press("Back");
  await sees("It waited 50 ms for three uploads");
  await select("It waited 50 ms for three uploads");
  await press("Side thread");
  await sees(DEMO_REPLY);
  const idIn = (hash: string) => /id=([^&]+)/.exec(hash)?.[1];
  expect(idIn(window.location.hash)).toBe(idIn(side));
});

it("dismisses a thread's error", async () => {
  await tap("Fix the flaky upload test");
  await sees("It waited 50 ms for three uploads");
  const threadId = /id=([^&]+)/.exec(window.location.hash)?.[1] ?? "";
  await act(async () =>
    hosts.of("demo").streams.setError(threadId, "The provider is overloaded"),
  );
  await openStrip("The provider is overloaded");
  await press("Dismiss", dialog() as HTMLElement);
  await eventually(() =>
    expect(text()).not.toContain("The provider is overloaded"),
  );
  expect(dialog()).toBeNull();
});

it("stops a sub-agent from its thread", async () => {
  await tap("Speed up the checkout page");
  await openStrip("2 sub-agents and 1 background terminal running");
  const { compose } = hosts.of("demo").api;
  const stop = vi.spyOn(compose, "stop").mockResolvedValue();
  await press("Stop sub-agent", dialog() as HTMLElement);
  expect(stop).toHaveBeenCalledTimes(1);
  expect(window.location.hash).toContain("sheet=running");
});

it("stops a background terminal from its thread", async () => {
  await tap("Speed up the checkout page");
  await sees("· 2 sub-agents and 1 background terminal");
  await openStrip("2 sub-agents and 1 background terminal running");
  const rows = [...(dialog()?.querySelectorAll("[role=treeitem]") ?? [])];
  expect(rows.map((row) => row.getAttribute("data-row-label"))).toEqual([
    "Check the cart's photos",
    "Dev server",
    "Check the receipt's photos",
  ]);
  await press("Stop terminal", dialog() as HTMLElement);
  await eventually(() =>
    expect(dialog()?.textContent).not.toContain("Dev server"),
  );
  // What else runs is still there.
  expect(dialog()?.textContent).toContain("2 sub-agents running");
  expect(dialog()?.textContent).toContain("Check the cart's photos");
});

it("deletes a sub-agent that has finished", async () => {
  await tap("Speed up the checkout page");
  await sees("· 2 sub-agents");
  await openPicker("Tools");
  await tap("Check the cart's photos, Running");
  await sees("opus (high) · Running for");
  await openPicker("Thread options");
  await asked("Once it has finished");
  await act(async () => window.history.back());
  await eventually(() => expect(dialog()).toBeNull());
  const { threadActions } = hosts.of("demo").api;
  const deleteSubAgent = vi.spyOn(threadActions, "deleteSubAgent");
  await press("Back");
  await sees("· 2 sub-agents");
  await openPicker("Tools");
  await tap("Look for a way to measure pages, Finished");
  await sees("haiku · Finished");
  await openPicker("Thread options");
  await tap("Delete sub-agent", dialog() as HTMLElement);
  await asked("Delete sub-agent?");
  await press("Delete", dialog() as HTMLElement);
  await sees("· 2 sub-agents");
  expect(deleteSubAgent).toHaveBeenCalledTimes(1);
  await openPicker("Tools");
  expect(dialog()?.textContent).not.toContain("Look for a way");
});

it("changes a thread's agent and clears it from the list's menu", async () => {
  await hold("Which image format is smallest?");
  await tap("Change agent or model", dialog() as HTMLElement);
  await asked("gemma3:12b");
  await tap("Opus", dialog() as HTMLElement);
  await eventually(() => expect(dialog()).toBeNull());
  await sees("WebP opens in more places");
  await press("Back");
  await isHome();
  await hold("Which image format is smallest?");
  await tap("Clear history", dialog() as HTMLElement);
  await asked("Clear this thread's history?");
  await press("Clear", dialog() as HTMLElement);
  await isHome();
  await tap("Which image format is smallest?");
  await sees("No messages yet");
});

it("has a thread go on after a usage limit", async () => {
  await act(() => link.runDemoEvent("usage_limit", 0));
  await tap("Add search to the gallery");
  await openStrip("Usage limit reached");
  await asked("You've hit your 5-hour limit. Resume this turn automatically");
  await press("Yes, resume automatically", dialog() as HTMLElement);
  await eventually(() => expect(dialog()).toBeNull());
  await openStrip("Usage limit reached · resuming in");
  await press("Already reset", dialog() as HTMLElement);
  await sees("The rate limit has reset.");
  await sees("Working for");
  expect(text()).not.toContain("Usage limit reached");
});

it("leaves a turn that stopped at a usage limit as it is", async () => {
  await act(() => link.runDemoEvent("usage_limit", 0));
  await tap("Add search to the gallery");
  await openStrip("Usage limit reached");
  await press("No", dialog() as HTMLElement);
  await eventually(() => expect(text()).not.toContain("Usage limit reached"));
  expect(box()).toBeTruthy();
});

it("shows how much is used of the context and the limits", async () => {
  await tap("Fix the flaky upload test");
  await sees("Opus · Medium");
  await openPicker(OPTIONS);
  await tap("Context usage: 7%", dialog() as HTMLElement);
  await asked("of 200k");
  await asked("7 days");
  expect(dialog()?.textContent).toContain("64%");
});

it("has the limits at the foot of Home, and reads them again after a turn", async () => {
  const quota = vi.spyOn(hosts.of("demo").api.usage, "listQuotas");
  const row = () =>
    page
      .querySelector('button[aria-label^="Limits: "]')
      ?.getAttribute("aria-label");
  await eventually(() =>
    expect(row()).toBe("Limits: Claude Code 5h 64%, GitHub Copilot 1mo 86%"),
  );
  await wait(5000);
  expect(quota).not.toHaveBeenCalled();
  await act(() => link.runDemoEvent("usage_limit", 0));
  await eventually(() =>
    expect(row()).toMatch(/^Limits: Claude Code 5h resets in 2h, /),
  );
  expect(quota).toHaveBeenCalledTimes(1);
  await act(() => link.runDemoEvent("drop", 0));
  await wait(3000);
  expect(quota).toHaveBeenCalledTimes(2);

  await openPicker(row() ?? "");
  await asked("GitHub Copilot limits");
  await act(async () => window.history.back());
  await eventually(() => expect(dialog()).toBeNull());

  // Picked in the settings, for this computer.
  await press("Settings");
  await eventually(() => switchNamed("Claude Code").click());
  await press("Back");
  await eventually(() => expect(row()).toBe("Limits: GitHub Copilot 1mo 86%"));
  await act(async () => changeDevicePreferences({ showUsageInSidebar: false }));
  expect(row()).toBeUndefined();
});

/** The titles on the cards of the column that shows. */
const cards = () =>
  [
    ...page.querySelectorAll<HTMLElement>(
      "[data-board-column] [data-row-label]",
    ),
  ].map((card) => card.dataset.rowLabel);
const hasCards = (titles: string[]) =>
  eventually(() => expect(cards()).toEqual(titles));
const openBoard = async () => {
  await tap("studio", page);
  await hasCards(["Speed up the checkout page"]);
};
const openColumn = (label: string) =>
  act(async () => {
    const tabs = [
      ...page.querySelectorAll<HTMLElement>("nav button, [role=tab]"),
    ];
    const tab = tabs.find((t) => t.textContent?.startsWith(label));
    if (!tab) throw new Error(`No column "${label}" in: ${text()}`);
    tab.click();
  });
const pressOn = (title: string, label: string) =>
  press(
    label,
    page.querySelector(`[data-row-label="${title}"]`) as HTMLElement,
  );
const moveTo = async (column: string) => {
  await tap("Move to", dialog() as HTMLElement);
  await eventually(() => expect(hasRow(column)).toBeTruthy());
  await tap(column, dialog() as HTMLElement);
};

const isThread = () =>
  eventually(() => expect(window.location.hash).toMatch(/^#thread/));

it("opens a board on what's in progress, then on the column last looked at", async () => {
  await openBoard();
  await openColumn("Todo");
  const todo = [
    "Let people sign in with a passkey",
    "Serve the photos as AVIF",
  ];
  await hasCards(todo);
  await press("Back");
  await isHome();
  await tap("studio", page);
  await hasCards(todo);
});

it("folds a project with its chevron, and stays home", async () => {
  const studio = () =>
    page.querySelector('[data-row-label="studio"]') as HTMLElement;
  expect(text()).toContain("Fix the flaky upload test");
  await press("Collapse project", studio());
  expect(text()).not.toContain("Fix the flaky upload test");
  await press("Expand project", studio());
  expect(text()).toContain("Fix the flaky upload test");
  expect(window.location.hash).toBe("");
});

it("moves a card to another column from its menu", async () => {
  await openBoard();
  await openColumn("Todo");
  await pressOn("Serve the photos as AVIF", "Task actions");
  await asked("Move to");
  await moveTo("Backlog");
  await eventually(() => expect(dialog()).toBeNull());
  await hasCards(["Let people sign in with a passkey"]);
  await openColumn("Backlog");
  await hasCards(["Gift cards", "Serve the photos as AVIF"]);
});

it("puts a card back when it couldn't be moved, and says why", async () => {
  await openBoard();
  const { board } = hosts.of("demo").api;
  vi.spyOn(board, "moveTask").mockRejectedValueOnce(new Error("No room"));
  await pressOn("Speed up the checkout page", "Task actions");
  await asked("Move to");
  await moveTo("Review");
  await sees("Couldn't move the task");
  await sees("No room");
  await hasCards(["Speed up the checkout page"]);
});

it("asks who works on a task when its card starts it, then opens its thread if asked to", async () => {
  await openBoard();
  await openColumn("Todo");
  const { board } = hosts.of("demo").api;
  const startTask = vi.spyOn(board, "startTask");
  await pressOn("Serve the photos as AVIF", "Start");
  await asked("Open its thread after starting");
  await asked("Opus");
  await tap("Model: Opus · Claude Code (default)", dialog() as HTMLElement);
  await asked("Sonnet");
  await tap("Sonnet", dialog() as HTMLElement);
  await eventually(() =>
    expect(dialog()?.getAttribute("aria-label")).toBe("Start Task 15"),
  );
  await asked("Sonnet");
  const opensThread =
    dialog()?.querySelector<HTMLInputElement>("[role=switch]");
  expect(opensThread?.checked).toBe(false);
  await act(async () => opensThread?.click());
  await press("Start", dialog() as HTMLElement);
  await isThread();
  expect(startTask).toHaveBeenCalledWith(
    "demo-studio-15",
    expect.objectContaining({ backendId: "claude", model: "sonnet" }),
  );
  await sees("Work on Task 15");
  // Back is to the board, not to what was asked.
  await press("Back");
  await hasCards(["Let people sign in with a passkey"]);
  expect(dialog()).toBeNull();
});

it("stays on the board when a card starts a task, as the desktop does", async () => {
  await openBoard();
  await openColumn("Todo");
  await pressOn("Serve the photos as AVIF", "Start");
  await asked("Opus");
  await press("Start", dialog() as HTMLElement);
  await hasCards(["Let people sign in with a passkey"]);
  await eventually(() => expect(dialog()).toBeNull());
  expect(window.location.hash).toBe("#board?project=demo-studio");
});

it("asks before a task that's moved to Done loses work", async () => {
  await openBoard();
  await pressOn("Speed up the checkout page", "Task actions");
  await asked("Move to");
  await moveTo("Done");
  await asked("Finish Task 12 with uncommitted changes?");
  await press("Remove worktree", dialog() as HTMLElement);
  await eventually(() => expect(dialog()).toBeNull());
  await hasCards([]);
  await openColumn("Done");
  await eventually(() =>
    expect(cards()).toContain("Speed up the checkout page"),
  );
});

it("shows a task, saves what's changed and starts it at once, staying on it", async () => {
  await openBoard();
  await openColumn("Todo");
  await tap("Let people sign in with a passkey", page);
  await sees("Register one in the settings");
  const { board } = hosts.of("demo").api;
  const updateTask = vi.spyOn(board, "updateTask");
  await press("Edit description");
  await type("Only on **phones**");
  await press("Save");
  await sees("Only on phones");
  expect(updateTask).toHaveBeenCalledWith("demo-studio-14", {
    description: "Only on **phones**",
  });
  const startTask = vi.spyOn(board, "startTask");
  await press("Start");
  // With what's set for it, and as on the desktop it doesn't open its thread.
  await eventually(() =>
    expect(startTask).toHaveBeenCalledWith("demo-studio-14", null),
  );
  await sees("Working for");
  expect(window.location.hash).toMatch(/^#task\?/);
  await sees("task/14-let-people-sign-in-with-a-passkey");
});

it("deletes a task once that's confirmed, and is back at its board", async () => {
  await openBoard();
  await openColumn("Todo");
  await tap("Serve the photos as AVIF", page);
  await sees("Not started");
  await openPicker("Task actions");
  await tap("Delete task", dialog() as HTMLElement);
  await asked("Delete Task 15?");
  await press("Delete task", dialog() as HTMLElement);
  await hasCards(["Let people sign in with a passkey"]);
  expect(dialog()).toBeNull();
});

it("keeps what's written of a new task until it's on the board", async () => {
  const titleField = () => [...page.querySelectorAll("input")].find(isShown);
  const typeTitle = (title: string) =>
    act(async () => {
      const field = titleField() as HTMLInputElement;
      const { set } = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      ) as PropertyDescriptor;
      set?.call(field, title);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  await openBoard();
  await press("New task");
  await eventually(() => expect(titleField()).toBeTruthy());
  await typeTitle("Add a site map");
  await press("Back");
  await hasCards(["Speed up the checkout page"]);
  await openColumn("Backlog");
  await press("Add a task to Backlog");
  await eventually(() => expect(titleField()?.value).toBe("Add a site map"));
  const { board } = hosts.of("demo").api;
  vi.spyOn(board, "createTask").mockRejectedValueOnce(new Error("No room"));
  await press("Create task");
  await sees("No room");
  await press("Create task");
  await hasCards(["Gift cards", "Add a site map"]);
  await press("New task");
  await eventually(() => expect(titleField()?.value).toBe(""));
});

it("mentions a task's thread to the project thread", async () => {
  await openBoard();
  await pressOn("Speed up the checkout page", "Task actions");
  await asked("Mention in thread");
  await tap("Mention in thread", dialog() as HTMLElement);
  await isThread();
  await sees("Project thread");
  await eventually(() => expect(box()?.value).toMatch(/^@thread:\S+ $/));
});

const openDiff = async () => {
  await isOpen();
  await press("Tools");
  await eventually(() => expect(dialog()?.textContent).toContain("Diff"));
  await tap("Diff", dialog() as HTMLElement);
  await eventually(() => expect(window.location.hash).toMatch(/^#diff/));
};
/** A line's number: `row` counts the open file's from its first `@@`. */
const tapNumber = (row: number) =>
  act(async () => {
    const number = page.querySelector<HTMLElement>(`[data-diff-row="${row}"]`);
    if (!number) throw new Error(`No line ${row} in: ${text()}`);
    number.click();
  });
const comment = async (row: number, words: string) => {
  await tapNumber(row);
  await eventually(() =>
    expect(dialog()?.querySelector("textarea")).toBeTruthy(),
  );
  await type(words, dialog()?.querySelector("textarea"));
  await press("Comment", dialog() as HTMLElement);
  await eventually(() => expect(dialog()).toBeNull());
  await sees(words);
};

it("shows what changed in a thread's checkout, and sends comments on it", async () => {
  await tap("Fix the flaky upload test");
  await isThread();
  await openDiff();
  await sees("1 file");
  await tap("src/upload/upload.test.ts", page);
  await sees("await sleep(50);");
  await comment(3, "Say how long it may take.");
  expect(text()).toContain("Comment on line 22");
  await comment(2, "Where else is this?");
  expect(text()).toContain("Comment on removed line 22");
  await openPicker("Comment actions");
  await tap("Delete", dialog() as HTMLElement);
  await eventually(() => expect(text()).toContain("Send review (1)"));

  // They wait in the thread too, and lead back to their file.
  await press("Back");
  await isThread();
  await openStrip("1 comment");
  await act(async () =>
    dialog()?.querySelector<HTMLElement>("[data-row-label]")?.click(),
  );
  await sees("await sleep(50);");
  await openPicker("Send review (1)");
  await type("Thanks", dialog()?.querySelector("textarea"));
  await press("Send review (1)", dialog() as HTMLElement);

  await isThread();
  await sees("Code review: 1 comment");
  expect(text()).toContain("Thanks");
  expect(text()).not.toContain("Send review");
  expect(box()?.value).toBe("");
});

it("keeps a comment that couldn't be left, and the review that couldn't go", async () => {
  await tap("Fix the flaky upload test");
  await isThread();
  await openDiff();
  await tap("src/upload/upload.test.ts", page);
  await sees("await sleep(50);");
  await comment(3, "Say how long it may take.");
  const { drafts } = hosts.of("demo").reviews;
  // Someone else sent it meanwhile, and this phone hasn't heard.
  const send = vi
    .spyOn(hosts.of("demo").reviews, "send")
    .mockRejectedValueOnce({ code: "not_found" });
  await openPicker("Send review (1)");
  await type("Thanks", dialog()?.querySelector("textarea"));
  await press("Send review (1)", dialog() as HTMLElement);
  await sees("were sent or deleted meanwhile");
  expect(dialog()?.querySelector("textarea")?.value).toBe("Thanks");
  expect(send).toHaveBeenCalledOnce();
  expect(drafts.getState("demo-tests").comments).toHaveLength(1);
});

it("shows a board's own checkout, in the demo as it was committed", async () => {
  await openBoard();
  await openDiff();
  await sees("The working tree matches the last commit.");
  await press("Back");
  await hasCards(["Speed up the checkout page"]);
});

it("reads the comments of a computer it may only read", async () => {
  await tap("Fix the flaky upload test");
  await isThread();
  await openDiff();
  await tap("src/upload/upload.test.ts", page);
  await sees("await sleep(50);");
  await comment(3, "Say how long it may take.");
  const on = (changes: Partial<ComputerLink>) =>
    show({
      computers: [computer({ id: "demo", ...changes })],
      currentId: "demo",
    });
  await on({ name: "laptop", access: { level: "read" } });
  await sees("This phone can only read");
  expect(text()).toContain("Say how long it may take.");
  expect(text()).not.toContain("Send review");
  await tapNumber(2);
  expect(dialog()).toBeNull();
  await on({ name: "laptop", features: ["threads", "compose"] });
  await sees("Update AI Leash on laptop to see what changed from here.");
});

const openFiles = async () => {
  await isOpen();
  await press("Tools");
  await eventually(() => expect(dialog()?.textContent).toContain("Files"));
  await tap("Files", dialog() as HTMLElement);
  await eventually(() => expect(window.location.hash).toMatch(/^#files/));
};
const tapFile = async (name: string) => {
  await eventually(() =>
    expect(page.querySelector(`[data-row-label="${name}"]`)).toBeTruthy(),
  );
  await tap(name, page);
};

it("looks through a thread's checkout, and Back keeps the place", async () => {
  await tap("Fix the flaky upload test");
  await isThread();
  await openFiles();
  await tapFile("src");
  await tapFile("upload");
  await tapFile("upload.test.ts");
  await sees("toHaveLength(3)");
  expect(text()).toContain("src/upload · modified");
  await press("Show its diff");
  await eventually(() => expect(window.location.hash).toMatch(/^#diff/));
  await press("Back");
  await sees("src/upload · modified");

  await press("Mention in thread");
  await press("Back");
  await sees("upload.test.ts");
  await press("Back");
  await isThread();
  await eventually(() =>
    expect(box()?.value).toBe("@src/upload/upload.test.ts "),
  );
});

it("comments on a file's line, and shows a page as it reads", async () => {
  await tap("Fix the flaky upload test");
  await isThread();
  await openFiles();
  await tapFile("README.md");
  await sees("The shop: a gallery, a cart and a checkout.");
  // A link in it leads on.
  const link = [...page.querySelectorAll<HTMLElement>("a")].find(
    (a) => a.textContent === "build",
  );
  await act(async () => link?.click());
  await eventually(() => expect(window.location.hash).toContain("build.ts"));
  await eventually(() =>
    expect(page.querySelector('[data-diff-row="0"]')).toBeTruthy(),
  );
  await comment(1, "Is this still needed?");
  expect(text()).toContain("Comment on line 2");
  await press("Back");
  await press("Back");
  await press("Back");
  await isThread();
  await sees("1 comment");
});

it("opens the file an agent links to, at its lines", async () => {
  await tap("Speed up the checkout page");
  await isThread();
  await sees("The checkout page feels slow.");
  await wait(5000);
  const link = [...page.querySelectorAll<HTMLElement>("a")].find(
    (a) => a.textContent === "Item.tsx",
  );
  await act(async () => link?.click());
  await eventually(() =>
    expect(window.location.hash).toMatch(/^#file\?.*Item\.tsx&lines=10-18$/),
  );
  await eventually(() =>
    expect(page.querySelector('[data-diff-row="9"]')).toBeTruthy(),
  );
});

it("opens what git ignores only with Read & write", async () => {
  await tap("Fix the flaky upload test");
  await isThread();
  await openFiles();
  await tapFile(".env");
  await sees("SHOP_NAME");
  // Changed on the computer while one looks, which refuses then.
  const { files } = hosts.of("demo").api;
  const { readText } = files;
  const why = "Give this phone Read & write on the computer.";
  let level: "read" | "read_write" = "read_write";
  vi.spyOn(files, "readText").mockImplementation(async (of, path, at) => {
    if (level === "read" && path === ".env") {
      throw Object.assign(new Error(why), { code: "not_allowed" });
    }
    return readText(of, path, at);
  });
  const allow = async (next: typeof level) => {
    level = next;
    const changed = { ...demo(), access: { level } };
    await show({ computers: [changed], currentId: "demo" });
  };
  await allow("read");
  await sees(".env is locked");
  expect(text()).toContain(why);
  expect(text()).not.toContain("SHOP_NAME");
  await press("Back");
  // It's still listed, and the others open.
  await sees(".env");
  await tapFile("package.json");
  await sees('"private": true');
  await press("Back");
  await tapFile(".env");
  await sees(".env is locked");
  await allow("read_write");
  await sees("SHOP_NAME");
});

it("has no files of a computer that's too old", async () => {
  await tap("Fix the flaky upload test");
  await isThread();
  await openFiles();
  await show({
    computers: [
      computer({
        id: "demo",
        name: "laptop",
        features: ["threads", "compose"],
      }),
    ],
    currentId: "demo",
  });
  await sees("Update AI Leash on laptop to see its files from here.");
});

const openGit = async (row: string) => {
  await isOpen();
  await press("Tools");
  await eventually(() => expect(dialog()?.textContent).toContain(row));
  await tap(row, dialog() as HTMLElement);
  await eventually(() => expect(window.location.hash).toMatch(/^#git/));
};
/** The rows, which of them is checked, and what's under each. */
const gitRows = () =>
  [...page.querySelectorAll<HTMLElement>("[data-row-label]")].map((row) =>
    [
      row.getAttribute("aria-selected") === "true" ? "✓" : "",
      row.dataset.rowLabel,
    ].join(""),
  );

it("switches a thread's branch, and says why it can't", async () => {
  await tap("Fix the flaky upload test");
  await isThread();
  await openGit("Branches");
  await eventually(() =>
    expect(gitRows()).toEqual([
      "✓task/9-flaky-upload-test",
      "main",
      "task/12-speed-up-checkout",
      "new-gallery",
      "old-prices",
    ]),
  );
  expect(text()).toContain("Checked out in primary");
  await tap("old-prices", page);
  await eventually(() => expect(gitRows()[0]).toBe("✓old-prices"));
  const { git } = hosts.of("demo").api;
  vi.spyOn(git, "switchBranch").mockRejectedValueOnce(
    new Error("Commit your changes first."),
  );
  await tap("new-gallery", page);
  await sees("Commit your changes first.");
  await press("Back");
  await isThread();
  await press("Tools");
  await eventually(() => expect(dialog()?.textContent).toContain("old-prices"));
});

it("says at the message box where a thread works and how much is asked, and leads there", async () => {
  const place = () =>
    page
      .querySelector('button[aria-label^="Branch"]')
      ?.getAttribute("aria-label");
  await tap("Fix the flaky upload test");
  await isThread();
  await eventually(() =>
    expect(place()).toBe("Branch: task/9-flaky-upload-test"),
  );
  await press("Branch: task/9-flaky-upload-test");
  await eventually(() => expect(gitRows()).toContain("old-prices"));
  await tap("old-prices", page);
  await eventually(() => expect(gitRows()[0]).toBe("✓old-prices"));
  await press("Back");
  await isThread();
  await eventually(() => expect(place()).toBe("Branch: old-prices"));
  await openPicker("Permission: Always ask");
  expect(window.location.hash).toMatch(/sheet=permission$/);
});

it("deletes a branch, by force once git refuses", async () => {
  await openBoard();
  await openGit("Branches and worktrees");
  await eventually(() => expect(gitRows()).toContain("new-gallery"));
  await press("Delete new-gallery");
  await eventually(() =>
    expect(dialog()?.textContent).toContain("This can't be undone."),
  );
  await press("Delete", dialog() as HTMLElement);
  await eventually(() =>
    expect(dialog()?.textContent).toContain("is not fully merged"),
  );
  await press("Force delete", dialog() as HTMLElement);
  await eventually(() => expect(dialog()).toBeNull());
  await eventually(() => expect(gitRows()).not.toContain("new-gallery"));
  expect(window.location.hash).toMatch(/^#git\?project=demo-studio$/);
});

it("makes a worktree, and starts a thread there", async () => {
  await press("New thread");
  await sees("primary");
  await openPicker("Worktree: primary");
  await tap("Branches and worktrees", dialog() as HTMLElement);
  await eventually(() => expect(gitRows()).toContain("old-prices"));
  await openColumn("Worktrees");
  await openPicker("New worktree…");
  await tap("Use an existing branch", dialog() as HTMLElement);
  await eventually(() =>
    expect(
      dialog()?.querySelector('[data-row-label="new-gallery"]'),
    ).toBeTruthy(),
  );
  await tap("new-gallery", dialog() as HTMLElement);
  await asked("Make a new branch");
  await press("Create", dialog() as HTMLElement);
  await eventually(() => expect(gitRows()).toContain("new-gallery"));
  await eventually(() => expect(dialog()).toBeNull());
  await tap("new-gallery", page);
  // Back at the message, which goes there.
  await eventually(() => expect(window.location.hash).toBe("#new-thread"));
  await eventually(() =>
    expect(
      page.querySelector('[aria-label="Worktree: new-gallery"]'),
    ).toBeTruthy(),
  );
});

it("picks a new worktree for a thread at once, or switches the branch", async () => {
  await newThreadIn("studio");
  await openPicker("Branch: main");
  await tap("New branch…", dialog() as HTMLElement);
  await eventually(() => expect(dialog()?.querySelector("input")).toBeTruthy());
  await typeName("dark-mode");
  await press("Create", dialog() as HTMLElement);
  await eventually(() => expect(dialog()).toBeNull());
  await eventually(() => expect(status("Branch: dark-mode")).toBeTruthy());
  // In a worktree it's that one's.
  await openPicker("Worktree: primary");
  await tap("task-9", dialog() as HTMLElement);
  await eventually(() => expect(dialog()).toBeNull());
  await openPicker("Branch: task/9-flaky-upload-test");
  await tap("old-prices", dialog() as HTMLElement);
  await eventually(() => expect(dialog()).toBeNull());
  await eventually(() => expect(status("Branch: old-prices")).toBeTruthy());

  await press("New worktree");
  await eventually(() => expect(status("Worktree: New worktree")).toBeTruthy());
  expect(window.location.hash).toBe("#new-thread");
});

it("only shows the branches to a phone that may only read", async () => {
  await tap("Fix the flaky upload test");
  await isThread();
  await openGit("Branches");
  await eventually(() => expect(gitRows()).toHaveLength(5));
  const { git } = hosts.of("demo").api;
  const change = vi.spyOn(git, "switchBranch");
  await show({
    computers: [
      computer({ id: "demo", name: "laptop", access: { level: "read" } }),
    ],
    currentId: "demo",
  });
  await sees("This phone can only read");
  await tap("old-prices", page);
  expect(change).not.toHaveBeenCalled();
  expect(text()).not.toContain("New branch");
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
          hosts={hosts}
          role={role}
          version="0.2.0"
          commit="abc1234"
          appId="dev.patheticgeek.aileash"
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

it("has only the update for a computer it has no version in common with", async () => {
  const connect = vi.fn(async () => {});
  const old = computer({ id: "a", name: "laptop", address: "10.0.0.5:1" });
  const other = computer({ id: "b", name: "attic" });
  const refused: ComputerLink = {
    ...old,
    phase: "refused",
    outdated: "computer",
    // As the plugin has it: they go with the connection.
    threads: [],
    projects: [],
    prompts: [],
  };
  const on = (laptop: ComputerLink) =>
    show({ computers: [laptop, other], currentId: "a" }, { connect });
  await on(refused);
  expect(text()).toContain("Update AI Leash on laptop");
  expect(text()).not.toContain("Download update");

  await on({ ...refused, outdated: "phone" });
  expect(text()).toContain(
    "Update AI Leash on your phone to connect to laptop",
  );
  // A build from source looks for a release only now.
  const release = {
    tag_name: "android-v0.3.0",
    draft: false,
    prerelease: false,
    published_at: "2026-12-24T12:00:00Z",
    assets: [
      { name: "ai-leash.apk", browser_download_url: "https://a.b/c.apk" },
    ],
  };
  const fetched = vi.fn(async (_url: string) => Response.json([release]));
  vi.stubGlobal("fetch", fetched);
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  await press("Download update");
  expect(fetched).toHaveBeenCalledTimes(1);
  expect(open.mock.calls[0][0]).toBe("https://a.b/c.apk");
  await press("Try again");
  expect(connect).toHaveBeenCalledWith("10.0.0.5:1");

  // Also in place of a thread that was open, with a way to the others.
  await act(async () => {
    window.location.hash = "thread?id=demo-search";
  });
  await sees("Update AI Leash on your phone to connect to laptop");
  await press("laptop, Update needed. Switch computer");
  await asked("attic");
});

it("says which app to update for a computer that's being added", async () => {
  const connect = vi.fn(async () => {});
  const cancelAdding = vi.fn(async () => {});
  const address = "192.168.1.20:4000";
  const adding = computer({
    id: "new",
    address,
    name: address,
    phase: "refused",
    outdated: "phone",
  });
  await show(
    { computers: [], currentId: null, adding },
    { connect, cancelAdding },
  );
  expect(text()).toContain(
    `Update AI Leash on your phone to connect to ${address}`,
  );
  await press("Try again");
  expect(connect).toHaveBeenCalledWith(address);
  await press("Back");
  expect(cancelAdding).toHaveBeenCalled();
});

it("says which app is behind while they still work together", async () => {
  const on = (changes: Partial<ComputerLink>) =>
    show({
      computers: [computer({ id: "a", name: "laptop", ...changes })],
      currentId: "a",
    });
  const isNewer = "laptop has a newer AI Leash";
  const isOlder = "Update AI Leash on laptop for everything this app can do.";
  await on({ protocols: { phone: 1, computer: 2 } });
  expect(text()).toContain(isNewer);
  expect(text()).toContain("Speed up the checkout page");
  await on({ protocols: { phone: 2, computer: 1 } });
  expect(text()).toContain(isOlder);
  expect(text()).not.toContain(isNewer);
  await on({ protocols: { phone: 2, computer: 2 } });
  expect(text()).not.toContain(isOlder);
  // There's no telling once it's gone.
  await on({ protocols: { phone: 1, computer: 2 }, phase: "retrying" });
  expect(text()).not.toContain(isNewer);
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
  await tap("Add search to the gallery");
  await sees("Answer this on your computer");
  expect(openTakeover).not.toHaveBeenCalled();
  await show(state, calls, "takeover");
  expect(closeTakeover).toHaveBeenCalled();
});

/** One line where the buttons would be, whose sheet says what to do. */
const canOnlyRead = async () => {
  await openStrip("This phone can only read");
  await asked("Give it Read & write on laptop");
  await press("Done", dialog() as HTMLElement);
  await eventually(() => expect(dialog()).toBeNull());
};

it("says why nothing can be written", async () => {
  const on = (changes: Partial<ComputerLink>) =>
    show({ computers: [computer({ id: "a", ...changes })], currentId: "a" });
  await on({ name: "laptop", access: { level: "read" } });
  await tap("Fix the flaky upload test");
  await canOnlyRead();
  expect(box()).toBeNull();
  await on({ name: "laptop", features: ["threads"] });
  await sees("Update AI Leash on laptop to write from here.");
  expect(box()).toBeNull();
});

it("shows a usage limit it can do nothing about", async () => {
  await act(() => link.runDemoEvent("usage_limit", 0));
  const on = (changes: Partial<ComputerLink>) =>
    show({
      computers: [computer({ id: "demo", ...changes })],
      currentId: "demo",
    });
  await on({ name: "laptop", access: { level: "read" } });
  await tap("Add search to the gallery");
  await openStrip("Usage limit reached");
  await asked("You've hit your 5-hour limit. Resets at");
  expect(dialog()?.textContent).not.toContain("Already reset");
  // Said under it already.
  expect(text()).not.toMatch(/Resets at [^.]*\. This phone/);
  await press("Done", dialog() as HTMLElement);
  await eventually(() => expect(dialog()).toBeNull());
  await press("Tools");
  await asked("Claude Code limits");
  await on({ name: "laptop", features: ["threads", "compose"] });
  await act(async () => window.history.back());
  await eventually(() => expect(dialog()).toBeNull());
  await openStrip("Usage limit reached");
  await asked("Update AI Leash on laptop to resume threads from here.");
});

it("says why nothing can be done to a thread", async () => {
  const on = (changes: Partial<ComputerLink>) =>
    show({ computers: [computer({ id: "a", ...changes })], currentId: "a" });
  await on({ name: "laptop", access: { level: "read" } });
  await hold("Fix the flaky upload test");
  await asked("This phone can only read. Give it Read & write on laptop");
  expect(dialog()?.querySelector("[role=option]")).toBeNull();
  // Clearing and picking came before the rest.
  await on({ name: "laptop", features: ["threads", "compose"] });
  await asked("Update AI Leash on laptop to rename, finish or delete threads");
  expect(dialog()?.textContent).toContain("Clear history");
  expect(dialog()?.textContent).not.toContain("Mark as done");
});

it("says why no thread can be started", async () => {
  const on = (changes: Partial<ComputerLink>) =>
    show({ computers: [computer({ id: "a", ...changes })], currentId: "a" });
  await on({ name: "laptop", access: { level: "read" } });
  await press("New thread");
  await canOnlyRead();
  expect(box()).toBeNull();
  await on({ name: "laptop", features: ["threads", "compose"] });
  await sees("Update AI Leash on laptop to start threads from here.");
  expect(box()).toBeNull();
});

it("shows a board it can't change, and says why", async () => {
  const on = (changes: Partial<ComputerLink>) =>
    show({
      computers: [computer({ id: "demo", ...changes })],
      currentId: "demo",
    });
  await on({ name: "laptop", access: { level: "read" } });
  await openBoard();
  await canOnlyRead();
  expect(page.querySelector('button[aria-label="New task"]')).toBeNull();
  await openColumn("Todo");
  await tap("Let people sign in with a passkey", page);
  await sees("Register one in the settings");
  expect(page.querySelector('button[aria-label="Edit title"]')).toBeNull();
  await on({ name: "laptop", features: ["threads", "compose"] });
  await sees("Update AI Leash on laptop to change its tasks from here.");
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
  await press("laptop, Connected. Switch computer");
  await wait(100);
  const row = [...document.querySelectorAll<HTMLElement>("[role=option]")].find(
    (r) => r.dataset.rowLabel === "attic, 1 waiting for you",
  );
  await act(async () => row?.click());
  expect(showComputer).toHaveBeenCalledWith("attic");
  await wait(100);
  expect(window.location.hash).toBe("");

  await openPicker("laptop, Connected. Switch computer");
  await tap("Add a computer", dialog() as HTMLElement);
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

it("turns a plan down with what to change, on a computer that takes it", async () => {
  const send = vi.fn(async () => {});
  const asks = prompt("a", "Resize the photos");
  const plan = {
    ...asks,
    request: { ...asks.request, kind: "plan" },
  } as typeof asks;
  const laptop = computer({ id: "laptop", name: "laptop", prompts: [plan] });
  const on = (features: string[]) =>
    show(
      { computers: [{ ...laptop, features }], currentId: "laptop" },
      { send },
      "takeover",
    );
  await on(["threads"]);
  await wait(1000);
  expect(text()).toContain("Approve");
  expect(text()).not.toContain("Reject with feedback");

  await on(["threads", "plan_feedback"]);
  await press("Reject with feedback");
  const field = page.querySelector("textarea") as HTMLTextAreaElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )?.set?.call(field, "Keep the originals");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await press("Reject with feedback");
  expect(send).toHaveBeenCalledWith("laptop", {
    type: "answer_permission",
    requestId: "a",
    approved: false,
    feedback: "Keep the originals",
  });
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
        <App
          link={link}
          hosts={hosts}
          role="main"
          version="0.2.2"
          commit="abc1234"
          appId="dev.patheticgeek.aileash"
          isDevBuild={isDevBuild}
        />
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
  expect(text()).toContain("Update available");
  expect(text()).toContain("0.2.5");
  await press("Download latest");
  expect(opened).toHaveBeenCalledWith("https://example.com/app.apk");
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("has no update when it's the newest", async () => {
  await openSettings(async () =>
    Response.json([release("android-v0.2.2", "app.apk")]),
  );
  expect(text()).toContain("0.2.2");
  expect(text()).toContain("Latest");
  expect(text()).not.toContain("Download latest");
  expect(text()).not.toContain("Update available");
});

it("offers no download when GitHub doesn't answer", async () => {
  await openSettings(async () => new Response("", { status: 403 }));
  expect(text()).not.toContain("Update available");
  expect(text()).not.toContain("Download latest");
  expect(text()).not.toContain("Latest");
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

it("never looks in a build from source", async () => {
  await openApp(behind(30), { isDevBuild: true });
  expect(fetch).not.toHaveBeenCalled();
  expect(text()).toContain("Dev");
  expect(text()).not.toContain("Update available");
});
