import { createFakeHost } from "@ai-leash/client/testing";
import { THREADS } from "@ai-leash/client/topics";
import { HostCallError } from "@ai-leash/core/host";
import type { RemotePrompt } from "@ai-leash/core/remote";
import type {
  StartThreadParams,
  Thread,
  ThreadItem,
} from "@ai-leash/core/types";
import { createStaticUiHost } from "@ai-leash/ui/host";
import { UiRoot } from "@ai-leash/ui/shell";
import { messageText, writeMessage } from "@ai-leash/ui/testing";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "./App";
import {
  changeDevicePreferences,
  importOldPreferences,
  readDevicePreferences,
} from "./devicePreferences";
import { createBrowserLink } from "./link/browserLink";
import {
  type ComputerHosts,
  createComputerHost,
  createComputerHosts,
} from "./link/computerHosts";
import type { ComputerLink, HostLink, LinkState } from "./link/hostLink";
import { createKept } from "./link/kept";

// The whole app against the demo's script, without a phone.

let link: HostLink;
let hosts: ComputerHosts;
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
    const button = buttons.find((b) => {
      const name = b.getAttribute("aria-label") ?? b.textContent ?? "";
      // "Tools" goes on to say which Actions run.
      const isIt =
        name === label || (label === "Tools" && name.startsWith("Tools:"));
      return isIt && isShown(b);
    });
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
  hosts = createComputerHosts(link);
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
  page.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// The notification's button opens the app on it too, so on any screen.

const tap = (label: string, within: ParentNode = document) =>
  act(async () => {
    const row = within.querySelector<HTMLElement>(
      `[data-row-label="${label}"]`,
    );
    if (!row) throw new Error(`No row "${label}" in: ${text()}`);
    row.click();
  });
// The page's history moves in real time, whatever the timers say.
// happy-dom tells of a new hash on a real timer: until then the hash is the next
// screen's and what's rendered is still the last one's.
let heard = "";
for (const event of ["hashchange", "popstate"]) {
  window.addEventListener(event, () => {
    heard = window.location.hash;
  });
}
// React renders only as an `act` ends, so each look has its own.
const eventually = (check: () => void) =>
  vi.waitFor(async () => {
    const before = heard;
    await act(() => vi.advanceTimersByTimeAsync(0));
    // The app had heard of where it is before this render.
    const { hash } = window.location;
    expect([before, heard]).toEqual([hash, hash]);
    check();
  });
const sees = (words: string) =>
  eventually(() => expect(text()).toContain(words));

const box = () =>
  page.querySelector<HTMLElement>('[role="textbox"][aria-label="Message"]');
/** What's written in the message box. */
const boxText = () => {
  const at = box();
  return at ? messageText(at) : undefined;
};
const type = (words: string, into = box()) =>
  act(async () => {
    if (!into) throw new Error(`No message box in: ${text()}`);
    into.focus();
    if (!(into instanceof HTMLTextAreaElement)) {
      writeMessage(into, words);
      return;
    }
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

const pressAttach = async (row: string) => {
  await press("Attach");
  await eventually(() => expect(dialog()).toBeTruthy());
  await tap(row);
};

/** How many threads the demo has, side threads too. */
const threadCount = () =>
  hosts("demo").topics.read(THREADS, {}).value?.byId.size ?? 0;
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
/** Has the demo answer `threads.start` some other way, once per `answer`. */
function onStart(
  ...answers: ((params: StartThreadParams) => Promise<unknown>)[]
) {
  const { host } = hosts("demo");
  const { request } = host;
  const asked: StartThreadParams[] = [];
  host.request = ((method, params) => {
    if (method !== "threads.start") return request(method, params);
    const thread = params as StartThreadParams;
    asked.push(thread);
    const answer = answers.shift();
    return answer ? answer(thread) : request("threads.start", thread);
  }) as typeof request;
  return {
    asked,
    start: (t: StartThreadParams) => request("threads.start", t),
  };
}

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
/** What's asked of the demo's computer from here on. `failing`: the first time,
 * that one fails. */
function watchRequests(failing?: string, why = new Error("No room")) {
  const { host } = hosts("demo");
  const request = host.request.bind(host);
  let hasFailed = false;
  return vi.spyOn(host, "request").mockImplementation((method, params) => {
    if (method !== failing || hasFailed) return request(method, params);
    hasFailed = true;
    return Promise.reject(why);
  });
}

const openDiff = async () => {
  // The screen's hash changes before it's there.
  await eventually(() =>
    expect(page.querySelector('[aria-label^="Tools"]')).not.toBeNull(),
  );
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

const openFiles = async () => {
  await eventually(() =>
    expect(page.querySelector('[aria-label^="Tools"]')).not.toBeNull(),
  );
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

const openGit = async (row: string) => {
  await eventually(() =>
    expect(page.querySelector('[aria-label^="Tools"]')).not.toBeNull(),
  );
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

// What only a phone can do: computers that aren't the demo.
async function show(
  state: Partial<LinkState>,
  calls: Partial<HostLink> = {},
  role: "main" | "takeover" = "main",
  computerHosts = hosts,
) {
  const whole = { ...link.getState(), ...state } as LinkState;
  await act(async () => {
    root.render(
      <UiRoot host={createStaticUiHost()}>
        <App
          link={{ ...link, ...calls, getState: () => whole }}
          hosts={computerHosts}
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

/** A computer that tells and answers only what the test has it. */
function fakeComputer(answers: Parameters<typeof createFakeHost>[0] = {}) {
  const host = createFakeHost(answers);
  const laptop = createComputerHost(host, "a");
  return { host, hosts: () => laptop };
}

/** One line where the buttons would be, whose sheet says what to do. */
const canOnlyRead = async () => {
  await openStrip("This phone can only read");
  await asked("Give it Read & write on laptop");
  await press("Done", dialog() as HTMLElement);
  await eventually(() => expect(dialog()).toBeNull());
};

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

const behind =
  (...daysAgo: number[]) =>
  async () =>
    Response.json(
      daysAgo.map((days, i) =>
        release(`android-v0.2.${3 + i}`, `app-${i}.apk`, days),
      ),
    );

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

/** A computer with 9 done threads, which tells of the first one by itself. */
async function withDoneThreads(
  answers: Parameters<typeof createFakeHost>[0] = {},
) {
  const done = (n: number): Thread => ({
    id: `done-${n}`,
    title: `Old ${n}`,
    state: "finished",
    isDone: true,
    updatedAt: 100 - n,
  });
  // Two to a page.
  const pageFrom = (first: number) => ({
    threads: [first, first + 1].filter((n) => n <= 9).map(done),
    done: { count: 9, taskCount: 0 },
    homePath: "/home/demo",
    nextCursor: first + 2 > 9 ? undefined : `${first + 2}`,
  });
  const { host, hosts } = fakeComputer({
    "threads.list": ({ cursor }) => pageFrom(Number(cursor)),
    ...answers,
  });
  const laptop = computer({
    id: "a",
    methods: ["threads.list", "threads.search", "threads.find"],
    topics: ["threads", "projects"],
  });
  const state = { computers: [laptop], currentId: "a" };
  await show(state, {}, "main", hosts);
  const begin = () =>
    act(async () => {
      host.followers("projects", {}).start({ projects: [] });
      const first = { ...pageFrom(1), nextCursor: "2" };
      host
        .followers("threads", {})
        .start({ ...first, threads: first.threads.slice(0, 1) });
    });
  await begin();
  const listed = () =>
    [
      ...page.querySelectorAll<HTMLElement>(
        '[aria-label="Done"] [data-row-label^=Old]',
      ),
    ].map((r) => Number(r.dataset.rowLabel?.slice(4)));
  return { host, begin, listed, done };
}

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

it("opens the thread a notification was tapped for, once", async () => {
  const threadOpened = vi.fn(async () => {});
  const tapped = { computerId: "demo", threadId: "demo-checkout" };
  await show({ threadToOpen: tapped }, { threadOpened });
  await act(() =>
    vi.waitFor(() =>
      expect(window.location.hash).toBe("#thread?id=demo-checkout"),
    ),
  );
  expect(threadOpened).toHaveBeenCalledOnce();
});

it("shows what it kept of a computer it can't reach", async () => {
  const kept = new Map<string, string>();
  const keeping = createKept(
    {
      ...link,
      readKept: async (computerId, name) =>
        kept.get(`${computerId}/${name}`) ?? null,
      writeKept: async (computerId, name, text) => {
        kept.set(`${computerId}/${name}`, text);
      },
    },
    "a",
  );
  const project = { id: "p", name: "site", rootPath: "/site", lastOpenedAt: 1 };
  const thread: Thread = {
    id: "t1",
    title: "Speed up the checkout",
    projectId: "p",
    state: "idle",
    updatedAt: 1,
  };
  const reply: ThreadItem = {
    type: "reply",
    id: { messageId: 1, part: 0 },
    at: 1,
    text: "It loads three scripts.",
  };
  const open = async (
    changes: Partial<ComputerLink>,
    host: ReturnType<typeof createFakeHost>,
  ) => {
    const app = createComputerHost(host, "a", keeping);
    const laptop = computer({ id: "a", name: "studio-laptop", ...changes });
    await show({ computers: [laptop], currentId: "a" }, {}, "main", () => app);
    await wait(0);
    return app;
  };

  // Read while it's there: the lists and the thread are kept.
  const fake = createFakeHost({});
  const app = await open(
    {
      phase: "connected",
      methods: [],
      topics: ["threads", "projects", "thread"],
    },
    fake,
  );
  await act(async () => {
    fake.followers("threads", {}).start({
      threads: [thread],
      done: { count: 0, taskCount: 0 },
      homePath: "/home",
    });
    fake.followers("projects", {}).start({ projects: [project] });
  });
  await tap("Speed up the checkout");
  const followers = fake.followers("thread", { threadId: "t1" });
  await eventually(() => expect(followers.count()).toBe(1));
  await act(async () => followers.start({ items: [reply], info: {} }));
  await act(async () => app.streams.keep());

  // The app starts again, and the computer is out of reach: it has said
  // nothing of itself.
  await act(async () => root.unmount());
  root = createRoot(page);
  window.location.hash = "";
  await open(
    {
      phase: "retrying",
      methods: null,
      topics: null,
      projects: [],
      threads: [],
      prompts: [],
    },
    createFakeHost({}),
  );
  await tap("Speed up the checkout");
  await sees("It loads three scripts.");
  await sees("Offline · last updated");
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

it("sends a message, and queues those written while a turn runs", async () => {
  await tap("Fix the flaky upload test");
  await sees("It waited 50 ms for three uploads");
  await say("Is it fast?");
  await sees("Is it fast?");
  expect(boxText()).toBe("");
  await sees("Waiting");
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

it("sends a message again as the same one, after an answer that got lost", async () => {
  await tap("Which image format is smallest?");
  await eventually(() => expect(box()).toBeTruthy());
  const { host } = hosts("demo");
  const request = host.request.bind(host);
  const ids: string[] = [];
  let lost = 1;
  vi.spyOn(host, "request").mockImplementation((method, params) => {
    if (method !== "threads.send") return request(method, params);
    ids.push((params as unknown as { clientId: string }).clientId);
    if (lost-- <= 0) return request(method, params as never);
    const error = { code: "no_answer", message: "No answer." } as const;
    return Promise.reject(new HostCallError(error));
  });
  await say("Is it fast?");
  await sees("No answer.");
  expect(boxText()).toBe("Is it fast?");
  await press("Send");
  await eventually(() => expect(boxText()).toBe(""));
  expect(ids[1]).toBe(ids[0]);
  await wait(20_000);
  // The computer got that one: the same words now are another message.
  lost = 1;
  await say("Is it fast?");
  await sees("No answer.");
  expect(ids[2]).not.toBe(ids[0]);
  // And so are changed words.
  await type("Is it slow?");
  await type("Is it fast?");
  await press("Send");
  await eventually(() => expect(boxText()).toBe(""));
  expect(ids[3]).not.toBe(ids[2]);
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
  await sees("Waiting");
  await say("/clear", "Queue");
  await sees("/clear runs once the agent has finished this turn.");
  expect(boxText()).toBe("/clear");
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
  await eventually(() => expect(boxText()).toBe("Half a thought"));
  await act(() => link.runDemoEvent("drop", 0));
  await wait(0);
  await press("Send");
  await sees("Not connected to studio-laptop");
  expect(boxText()).toBe("Half a thought");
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
  await sees("Waiting");
  expect(text()).toContain("times.csv");
  await wait(1000);
  expect(Object.keys(localStorage).join()).not.toContain("draft");
});

it("says why nothing can be written", async () => {
  const on = (changes: Partial<ComputerLink>) =>
    show({ computers: [computer({ id: "a", ...changes })], currentId: "a" });
  await on({ name: "laptop", access: { level: "read" } });
  await tap("Fix the flaky upload test");
  await canOnlyRead();
  expect(box()).toBeNull();
  await on({ name: "laptop", methods: null, topics: null });
  await sees("Update AI Leash on laptop to write from here.");
  expect(box()).toBeNull();
});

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
  expect(text()).toContain("photo-1.jpg");
});

it("starts a thread, and opens it live", async () => {
  const before = threadCount();
  await newThreadIn("studio");
  expect(hasRow("Project: studio")).toBeTruthy();
  await sees("primary");
  await say("Add a dark theme");
  await sees("Waiting");
  expect(text()).toContain("Add a dark theme");
  expect(threadCount()).toBe(before + 1);
  await wait(8000);
  expect(text()).toContain(DEMO_REPLY);
  // Its message box is that of any thread.
  await say("And a light one?");
  await sees("Waiting");
  // Back is to where it was started from, and nothing is left for the next.
  await press("Back");
  await sees("Projects");
  await press("New thread");
  await sees("What should the agent work on?");
  expect(boxText()).toBe("");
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
  const reaches = {
    methods: ["threads.send"],
    topics: ["preferences", "usage"],
  };
  const laptop = computer({
    id: "laptop",
    name: "laptop",
    isEncrypted: true,
    ...reaches,
  });
  const attic = computer({
    id: "attic",
    name: "attic",
    access: { level: "read" },
    ...reaches,
  });
  const fakes = {
    laptop: createFakeHost(),
    attic: createFakeHost(),
  };
  const computers = {
    laptop: createComputerHost(fakes.laptop, "laptop"),
    attic: createComputerHost(fakes.attic, "attic"),
  };
  const sends = { finished: false, failed: true, usageLimit: true };
  const prompts = true;
  const picks = { sideThreads: {}, projectThreads: {}, taskThreads: {} };
  /** What the computer tells the settings once they follow it. */
  const tell = async (
    of: keyof typeof fakes,
    finished: boolean,
    agent: { id: string; name: string },
  ) => {
    const meter = { id: "5h", window: "5h", usedPercent: 10, isPrimary: true };
    await act(async () => {
      fakes[of]
        .followers("preferences", {})
        .start({ ...picks, sends: { ...sends, prompts, finished } });
      fakes[of].followers("usage", {}).start({
        quotas: [{ agent, asOf: 0, pools: [{ id: "all", meters: [meter] }] }],
      });
    });
  };
  const showComputer = vi.fn(async () => {});
  const removeComputer = vi.fn(async () => {});
  const calls = { showComputer, removeComputer };
  const both = { computers: [laptop, attic], currentId: "laptop" };
  await show(both, calls, "main", (id) => computers[id as keyof typeof fakes]);
  await press("Settings");
  await sees("On laptop");
  await tell("laptop", true, { id: "claude", name: "Claude Code" });
  await sees("Connected · encrypted");
  await sees("Needs you, finished, failed, usage limit. Chosen on laptop");
  await sees("Claude Code");

  await openPicker("Computer: laptop, Read & write, Connected · encrypted");
  await tap("attic", dialog() as HTMLElement);
  await sees("On attic");
  expect(window.location.hash).toBe("#settings?computer=attic");
  await tell("attic", false, { id: "codex", name: "Codex" });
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
  await show(
    { ...both, computers: [laptop] },
    calls,
    "main",
    (id) => computers[id as keyof typeof fakes],
  );
  await sees("On laptop");
  await act(async () => window.history.back());
  await eventually(() => expect(dialog()).toBeNull());
  // One step, whatever was looked at.
  await press("Back");
  await eventually(() => expect(window.location.hash).toBe(""));
});

it("lists the computer's agents, and checks one", async () => {
  await press("Settings");
  await sees("On studio-laptop (demo)");
  await tap("Agents", page);
  await sees("External agents (ACP)");
  expect(window.location.hash).toBe("#settings?computer=demo&page=agents");
  await tap("Ollama", page);
  await sees("Connection");
  await press("Check");
  await sees("Ollama answers.");
  await press("Make default");
  await eventually(() => expect(text()).toContain("Default"));
  await press("Back");
  await sees("External agents (ACP)");
  await eventually(() =>
    expect(hasRow("Ollama")?.textContent).toContain("Default"),
  );
});

it("changes what a thread type starts with", async () => {
  await press("Settings");
  await sees("On studio-laptop (demo)");
  await tap("Agents", page);
  await sees("New threads");
  await openPickerOf(
    "Side thread: Claude Code's default · Default effort · Default mode",
  );
  await tap("Permission: Default mode", dialog() as HTMLElement);
  await eventually(() => expect(hasRow("Plan mode")).toBeTruthy());
  await tap("Plan mode", dialog() as HTMLElement);
  await eventually(() => expect(hasRow("Permission: Plan mode")).toBeTruthy());
});

it("changes the computer's preferences", async () => {
  await press("Settings");
  await sees("On studio-laptop (demo)");
  await tap("Threads", page);
  await sees("Usage limits");
  const resume = () => switchNamed("Resume automatically when a limit resets");
  expect(resume().checked).toBe(false);
  await act(async () => resume().click());
  await eventually(() => expect(resume().checked).toBe(true));
  await press("Back");
  await sees("On this phone");
  await tap("Files", page);
  await sees("Excluded from watching");
  const excluded = () => page.querySelector("textarea");
  expect(excluded()?.value).toContain(".git/objects/**");
  // Saved as the page is left, without the field losing focus.
  await type("**/dist/**", excluded());
  await press("Back");
  await sees("On this phone");
  await tap("Files", page);
  await eventually(() => expect(excluded()?.value).toBe("**/dist/**"));
});

it("leaves the settings with the last computer", async () => {
  await press("Settings");
  await sees("On this phone");
  await openPicker("Computer: studio-laptop (demo), Read & write, Connected");
  await press("Remove studio-laptop (demo)", dialog() as HTMLElement);
  await press("Remove", document.body);
  await eventually(() => expect(window.location.hash).toBe(""));
  expect(text()).toContain("Try the demo");
});

it("begins with the project of the thread last looked at", async () => {
  await tap("Add an RSS feed");
  await eventually(() => expect(box()).toBeTruthy());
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
  await eventually(() => expect(boxText()).toBe("Half a thought"));
  await sees("task-12");
  // A worktree is one project's.
  await openPickerOf("Project: studio");
  await tap("blog");
  await eventually(() => expect(dialog()).toBeNull());
  await eventually(() => expect(hasRow("Project: blog")).toBeTruthy());
  await eventually(() => expect(boxText()).toBe("Half a thought"));
  expect(text()).not.toContain("task-12");
  // Each project has its own, as in the window.
  await press("Back");
  await sees("Projects");
  await newThreadIn("studio");
  expect(boxText()).toBe("");
});

it("keeps the message when the thread couldn't start, and sends the same again", async () => {
  await newThreadIn("studio");
  await sees("primary");
  const { asked } = onStart(
    async () => {
      const lost = "The connection was lost.";
      throw new HostCallError({ code: "no_answer", message: lost });
    },
    async () => {
      throw new HostCallError({ code: "failed", message: "No room" });
    },
  );
  await say("Add a dark theme");
  await sees("Sending it again won't start it twice.");
  expect(boxText()).toBe("Add a dark theme");
  await press("Send");
  await sees("No room");
  await press("Send");
  await sees("Waiting");
  const [first, second, third] = asked.map((t) => t.threadId);
  expect(second).toBe(first);
  // That one was refused.
  expect(third).not.toBe(first);
  expect(window.location.hash).toContain(third);
});

it("opens the thread by itself when only the answer was lost", async () => {
  await newThreadIn("studio");
  await sees("primary");
  const { start } = onStart(async (thread) => {
    await start(thread);
    throw new HostCallError({ code: "no_answer", message: "No answer." });
  });
  await say("Add a dark theme");
  await sees("Waiting");
  expect(text()).not.toContain("What should the agent work on?");
});

it("makes a new worktree only as its thread starts", async () => {
  const requests = watchRequests();
  const made = () =>
    requests.mock.calls.filter(([method]) => method === "git.create_worktree");
  const branch = () =>
    page.querySelector<HTMLButtonElement>('[aria-label^="Branch: "]');
  await newThreadIn("studio");
  await openPicker("Worktree: primary");
  await tap("New worktree…");
  await press("Use this worktree", dialog() as HTMLElement);
  await eventually(() => expect(dialog()).toBeNull());
  // Its base, which can't be switched.
  await eventually(() => expect(status("Worktree: New worktree")).toBeTruthy());
  expect(branch()?.getAttribute("aria-label")).toBe("Branch: main");
  expect(branch()?.getAttribute("aria-disabled")).toBe("true");
  // It stays picked while the user is elsewhere, on the computer too.
  await wait(1000);
  await press("Back");
  await press("New thread");
  await eventually(() => expect(status("Worktree: New worktree")).toBeTruthy());
  const [saved] = requests.mock.calls
    .filter(([method]) => method === "drafts.save")
    .slice(-1);
  expect(saved[1]).toMatchObject({ newWorktree: { base: "main" } });
  expect(made()).toEqual([]);

  const { asked } = onStart();
  await say("!ls");
  await sees("1 tool used");
  const [{ newWorktree, command, text: message }] = asked;
  expect(newWorktree).toEqual({
    branch: expect.stringMatching(/^[a-z-]+$/),
    base: "main",
  });
  expect([command, message]).toEqual(["ls", undefined]);
  // The host made it, and the next thread starts from nothing.
  expect(made()).toEqual([]);
  await press("Back");
  await newThreadIn("studio");
  await sees("primary");
  expect(status("Worktree: New worktree")).toBeNull();
});

it("runs a new thread's local commands itself", async () => {
  const before = threadCount();
  await newThreadIn("studio");
  await sees("primary");
  await say("/model");
  await eventually(() => expect(dialog()?.textContent).toContain("gemma3:12b"));
  await tap("gemma3:12b");
  await sees("gemma3:12b");
  expect(boxText()).toBe("");
  expect(threadCount()).toBe(before);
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
  // The hash is there before the screen is.
  await eventually(() => expect(box()).toBeTruthy());
  await press("Back");
  await isHome();
  await mention("Fix the flaky upload test");
  expect(window.location.hash).toContain("id=demo-feed");
  await eventually(() => expect(boxText()).toBe("@thread:demo-tes "));
  await press("Back");
  await isHome();
  // Not in its own: a new one's, in its project.
  await mention("Add an RSS feed");
  expect(window.location.hash).toBe("#new-thread");
  await eventually(() => expect(boxText()).toBe("@thread:demo-fee "));
  expect(text()).toContain("blog");
});

it("doesn't mention into a side thread that was looked at last", async () => {
  await tap("Fix the flaky upload test");
  await sees("It waited 50 ms for three uploads");
  await select("It waited 50 ms for three uploads");
  await press("Side thread");
  await sees("Ask a quick side question");
  // Straight from it to the list, as through a notification and back.
  await act(async () => {
    window.location.hash = "";
  });
  await isHome();
  await hold("Add an RSS feed");
  await tap("Mention in thread", dialog() as HTMLElement);
  await eventually(() => expect(window.location.hash).toContain("demo-tes"));
});

it("removes a project once that's confirmed", async () => {
  await eventually(() =>
    expect(
      page.querySelector('[data-row-label="studio"] img[src^="data:"]'),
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

it("says why no thread can be started", async () => {
  const on = (changes: Partial<ComputerLink>) =>
    show({ computers: [computer({ id: "a", ...changes })], currentId: "a" });
  await on({ name: "laptop", access: { level: "read" } });
  await press("New thread");
  await canOnlyRead();
  expect(box()).toBeNull();
  await on({ name: "laptop", methods: ["threads.send"] });
  await sees("Update AI Leash on laptop to start threads from here.");
  expect(box()).toBeNull();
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
  expect(dialog()?.textContent).toMatch(/Running( for \w+)? · opus \(high\)/);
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

it("has the limits at the foot of Home, as the computer has them", async () => {
  const row = () =>
    page
      .querySelector('button[aria-label^="Limits: "]')
      ?.getAttribute("aria-label");
  await eventually(() =>
    expect(row()).toBe("Limits: Claude Code 5h 64%, GitHub Copilot 1mo 86%"),
  );
  await act(() => link.runDemoEvent("usage_limit", 0));
  await eventually(() =>
    expect(row()).toMatch(/^Limits: Claude Code 5h resets in 2h, /),
  );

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

it("opens a project on its own thread when that's picked, with the board a tap away", async () => {
  await act(async () => changeDevicePreferences({ projectOpens: "thread" }));
  await tap("studio", page);
  await isThread();
  await sees("Project thread");
  await press("Tools");
  await eventually(() => expect(dialog()).toBeTruthy());
  await tap("Board", dialog() as HTMLElement);
  await hasCards(["Speed up the checkout page"]);
  await press("Back");
  await isThread();
  await press("Back");
  await isHome();
  await hold("studio");
  await tap("Open board", dialog() as HTMLElement);
  await hasCards(["Speed up the checkout page"]);
  await press("Back");
  await isHome();
  await act(async () => changeDevicePreferences({ projectOpens: "board" }));
  await hold("studio");
  await tap("Open project thread", dialog() as HTMLElement);
  await isThread();
});

it("sorts a board as the settings say until another order is picked there", async () => {
  await act(async () => changeDevicePreferences({ boardSort: "created-asc" }));
  await openBoard();
  await press("Sort: Oldest first");
  await eventually(() => expect(dialog()).toBeTruthy());
  await tap("Manual order", dialog() as HTMLElement);
  await press("Back");
  await isHome();
  await act(async () => changeDevicePreferences({ boardSort: "updated-asc" }));
  await openBoard();
  // Its own order stays, until it's back on the settings' one.
  await press("Sort: Manual order");
  await eventually(() => expect(dialog()).toBeTruthy());
  await tap("Longest untouched", dialog() as HTMLElement);
  await press("Back");
  await isHome();
  await act(async () => changeDevicePreferences({ boardSort: "created-desc" }));
  await openBoard();
  await eventually(() =>
    expect(
      page.querySelector('button[aria-label="Sort: Newest first"]'),
    ).toBeTruthy(),
  );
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
  await hasCards(["Serve the photos as AVIF", "Gift cards"]);
});

it("puts a card back when it couldn't be moved, and says why", async () => {
  await openBoard();
  watchRequests("board.update_task");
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
  const asks = watchRequests();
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
  expect(asks).toHaveBeenCalledWith("board.start_task", {
    taskId: "15",
    pick: { agent: "claude", model: "sonnet" },
  });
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
  const asks = watchRequests();
  await press("Edit description");
  await type("Only on **phones**", page.querySelector("textarea"));
  await press("Save");
  await sees("Only on phones");
  expect(asks).toHaveBeenCalledWith("board.update_task", {
    taskId: "14",
    description: "Only on **phones**",
  });
  await press("Start");
  // With what's set for it, and as on the desktop it doesn't open its thread.
  await eventually(() =>
    expect(asks).toHaveBeenCalledWith("board.start_task", { taskId: "14" }),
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
  const { host } = hosts("demo");
  const request = host.request.bind(host);
  const spy = watchRequests("board.create_task");
  await press("Create task");
  await sees("No room");
  // This time it's made, and only the answer gets lost: asking again, unchanged,
  // doesn't make another.
  let isLost = true;
  spy.mockImplementation(async (method, params) => {
    const answer = await request(method, params as never);
    if (method !== "board.create_task" || !isLost) return answer;
    isLost = false;
    throw new HostCallError({ code: "no_answer", message: "No answer." });
  });
  await press("Create task");
  await sees("No answer.");
  await press("Create task");
  await hasCards(["Add a site map", "Gift cards"]);
  await press("New task");
  await eventually(() => expect(titleField()?.value).toBe(""));
});

it("finishes what's in review at once, and shows what's linked", async () => {
  await openBoard();
  await openColumn("Review");
  const card = page.querySelector(
    '[data-row-label="Fix the flaky upload test"]',
  );
  expect(card?.querySelector("a")?.getAttribute("href")).toBe(
    "https://tracker.example.com/WEB-482",
  );
  // One that a thread was only linked to shows it too.
  const linked = page.querySelector(
    '[data-row-label="Keep the layout still while photos load"]',
  );
  expect(linked?.querySelector('[aria-label="Open thread"]')).toBeTruthy();
  const asks = watchRequests();
  await press("Finish…");
  await asked("In Review");
  await press("Finish 2 tasks", dialog() as HTMLElement);
  await eventually(() => expect(dialog()).toBeNull());
  expect(asks).toHaveBeenCalledWith("board.finish_tasks", {
    taskIds: ["17", "9"],
    confirmedTaskIds: [],
    pickedWorktree: "ask",
  });
  await sees("Nothing in review");
  expect(window.location.hash).toBe("#board?project=demo-studio");
});

it("asks once about the worktrees of finished tasks", async () => {
  await openBoard();
  await openColumn("Review");
  const asks = watchRequests();
  const answer = asks.getMockImplementation();
  asks.mockImplementation((method, params) => {
    const { pickedWorktree } = params as { pickedWorktree?: string };
    if (method === "board.finish_tasks" && pickedWorktree === "ask") {
      const worktrees = [{ path: "/wt/cart" }, { path: "/wt/look" }];
      return Promise.resolve({ confirmations: [], worktrees }) as never;
    }
    return answer?.(method, params) as never;
  });
  await press("Finish…");
  await asked("In Review");
  await press("Finish 2 tasks", dialog() as HTMLElement);
  await asked("Remove the worktrees too?");
  const everyTime = dialog()?.querySelector<HTMLElement>('[role="switch"]');
  await act(async () => everyTime?.click());
  await press("Remove worktrees", dialog() as HTMLElement);
  await eventually(() => expect(dialog()).toBeNull());
  expect(asks).toHaveBeenCalledWith("preferences.update", {
    pickedWorktrees: "remove",
  });
  expect(asks).toHaveBeenCalledWith("board.finish_tasks", {
    taskIds: ["17", "9"],
    confirmedTaskIds: [],
    pickedWorktree: "remove",
  });
  await sees("Nothing in review");
});

it("tidies up what has waited, a task at a time", async () => {
  await openBoard();
  await openColumn("Todo");
  await openPickerOf("Epic: All epics");
  await tap("Tidy up", dialog() as HTMLElement);
  await asked("Gift cards");
  await tap("Drop", dialog() as HTMLElement);
  await asked("Serve the photos as AVIF");
  await tap("Keep", dialog() as HTMLElement);
  await asked("All looked at");
  await press("Back", dialog() as HTMLElement);
  await asked("Show tasks");
  await act(async () => window.history.back());
  await eventually(() => expect(dialog()).toBeNull());
  await openColumn("Done");
  await sees("Dropped");
});

it("keeps the order a board is sorted in", async () => {
  await openBoard();
  await openColumn("Todo");
  await press("Sort: Newest first");
  await eventually(() => expect(dialog()).toBeTruthy());
  await tap("Longest untouched", dialog() as HTMLElement);
  const sorted = [
    "Serve the photos as AVIF",
    "Let people sign in with a passkey",
  ];
  await hasCards(sorted);
  await press("Back");
  await isHome();
  await tap("studio", page);
  await hasCards(sorted);
});

it("parks an epic, which takes its tasks off the board", async () => {
  await openBoard();
  await openColumn("Todo");
  await openPickerOf("Epic: All epics");
  await tap("Epics", dialog() as HTMLElement);
  await asked("New epic");
  await tap("Performance", dialog() as HTMLElement);
  await asked("Park");
  await tap("Park", dialog() as HTMLElement);
  await asked("Resume");
  await hasCards(["Let people sign in with a passkey"]);
  await tap("Resume", dialog() as HTMLElement);
  await hasCards([
    "Let people sign in with a passkey",
    "Serve the photos as AVIF",
  ]);
});

it("links a thread to tasks, and finishes them with it", async () => {
  await hold("Add an RSS feed");
  await tap("Linked tasks…", dialog() as HTMLElement);
  await asked("Show when a post was last changed");
  await tap("Show when a post was last changed", dialog() as HTMLElement);
  await eventually(() =>
    expect(
      dialog()
        ?.querySelector('[data-row-label="Show when a post was last changed"]')
        ?.getAttribute("aria-checked"),
    ).toBe("true"),
  );
  await act(async () => window.history.back());
  await eventually(() => expect(dialog()).toBeNull());
  await hold("Add an RSS feed");
  await tap("Mark as done", dialog() as HTMLElement);
  await asked("Task 1 · Todo");
  // Nobody has begun it, so it isn't ticked.
  await tap("Show when a post was last changed", dialog() as HTMLElement);
  const asks = watchRequests();
  await press("Mark as done anyway", dialog() as HTMLElement);
  await isHome();
  await eventually(() => expect(isListed("Add an RSS feed")).toBe(false));
  expect(asks).toHaveBeenCalledWith("board.finish_tasks", {
    taskIds: ["blog-1"],
    confirmedTaskIds: [],
    pickedWorktree: "ask",
  });
  // The task wouldn't come back with it.
  expect(toastButtons()).not.toContain("Undo");
});

it("mentions a task to the project thread", async () => {
  await openBoard();
  await pressOn("Speed up the checkout page", "Task actions");
  await asked("Mention in thread");
  await tap("Mention in thread", dialog() as HTMLElement);
  await isThread();
  await sees("Project thread");
  await eventually(() => expect(boxText()).toMatch(/^@task:\S+ $/));
  await sees("Speed up the checkout page");
});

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
  expect(boxText()).toBe("");
});

it("keeps a comment that couldn't be left, and the review that couldn't go", async () => {
  await tap("Fix the flaky upload test");
  await isThread();
  await openDiff();
  await tap("src/upload/upload.test.ts", page);
  await sees("await sleep(50);");
  const failing = watchRequests("review.add_comment");
  await tapNumber(3);
  const written = () => dialog()?.querySelector("textarea");
  await eventually(() => expect(written()).toBeTruthy());
  await type("Say how long it may take.", written());
  await press("Comment", dialog() as HTMLElement);
  await sees("No room");
  expect(written()?.value).toBe("Say how long it may take.");
  await press("Comment", dialog() as HTMLElement);
  await eventually(() => expect(dialog()).toBeNull());

  // A deleted one comes back when the computer says no.
  failing.mockRestore();
  const undeleted = watchRequests("review.delete_comments");
  await openPicker("Comment actions");
  await tap("Delete", dialog() as HTMLElement);
  await sees("No room");
  expect(text()).toContain("Say how long it may take.");

  // Someone else sent it meanwhile, and this phone hasn't heard.
  undeleted.mockRestore();
  const gone = { code: "not_found", message: "Gone." } as const;
  watchRequests("threads.send", new HostCallError(gone));
  await openPicker("Send review (1)");
  await type("Thanks", dialog()?.querySelector("textarea"));
  await press("Send review (1)", dialog() as HTMLElement);
  await sees("were sent or deleted meanwhile");
  expect(dialog()?.querySelector("textarea")?.value).toBe("Thanks");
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
  await on({ name: "laptop", methods: ["threads.send"], topics: [] });
  await sees("Update AI Leash on laptop to see what changed from here.");
});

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
  await eventually(() => expect(boxText()).toBe("@src/upload/upload.test.ts "));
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
  const why = "Give this phone Read & write on the computer.";
  let level: "read" | "read_write" = "read_write";
  const { host } = hosts("demo");
  const request = host.request.bind(host);
  vi.spyOn(host, "request").mockImplementation((method, params) => {
    const isEnv = "path" in params && params.path === ".env";
    return level === "read" && isEnv && method === "files.text"
      ? Promise.reject(new HostCallError({ code: "not_allowed", message: why }))
      : request(method, params);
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
        methods: ["threads.send"],
        topics: [],
      }),
    ],
    currentId: "demo",
  });
  await sees("Update AI Leash on laptop to see its files from here.");
});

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
  const why = new HostCallError({
    code: "failed",
    message: "Commit your changes first.",
  });
  watchRequests("git.switch", why);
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

it("moves a started thread to another worktree, and to a new one", async () => {
  await tap("Fix the flaky upload test");
  await isThread();
  await eventually(() => expect(status("Worktree: task-9")).toBeTruthy());
  await openPicker("Worktree: task-9");
  await tap("primary", dialog() as HTMLElement);
  await eventually(() => expect(dialog()).toBeNull());
  await eventually(() => expect(status("Worktree: primary")).toBeTruthy());
  expect(status("Branch: main")).toBeTruthy();

  const asked = watchRequests();
  await press("New worktree");
  const moves = () =>
    asked.mock.calls.filter(([method]) => method === "threads.switch_worktree");
  await eventually(() => expect(moves()).toHaveLength(1));
  await eventually(() => expect(status("Worktree: primary")).toBeNull());
});

it("only shows the branches to a phone that may only read", async () => {
  await tap("Fix the flaky upload test");
  await isThread();
  await openGit("Branches");
  await eventually(() => expect(gitRows()).toHaveLength(5));
  const asked = watchRequests();
  await show({
    computers: [
      computer({ id: "demo", name: "laptop", access: { level: "read" } }),
    ],
    currentId: "demo",
  });
  await sees("This phone can only read");
  await tap("old-prices", page);
  expect(asked.mock.calls.map(([method]) => method)).not.toContain(
    "git.switch",
  );
  expect(text()).not.toContain("New branch");
});

it("lists what the computer tells, and until then what it was sent", async () => {
  const { host, hosts } = fakeComputer();
  const laptop = computer({ id: "a", topics: ["threads", "projects"] });
  const state = { computers: [laptop], currentId: "a" };
  await show(state, {}, "main", hosts);
  expect(text()).toContain("Speed up the checkout page");

  const threads: Thread[] = [
    { id: "one", title: "Tidy up", state: "idle", updatedAt: 1 },
    { id: "side", mainThreadId: "one", state: "idle", updatedAt: 2 },
  ];
  await act(async () => {
    host.followers("projects", {}).start({ projects: [] });
    host.followers("threads", {}).start({
      threads,
      done: { count: 0, taskCount: 0 },
      homePath: "/home/demo",
    });
  });
  // Not those of the list's own menu.
  const rows = [
    ...page.querySelectorAll<HTMLElement>(
      "[aria-label=Threads] [data-row-label]",
    ),
  ].filter((r) => !r.closest("dialog"));
  expect([...rows].map((r) => r.dataset.rowLabel)).toEqual(["Tidy up"]);
  // An older AI Leash there by now.
  const older = { ...laptop, methods: null, topics: null };
  await show({ ...state, computers: [older] }, {}, "main", hosts);
  expect(text()).toContain("Speed up the checkout page");
  expect(host.followers("threads", {}).count()).toBe(0);
});

it("answers a prompt, unless that was done already", async () => {
  const send = vi.fn(async () => {});
  const answer = vi.fn(async () => ({}));
  const { host, hosts } = fakeComputer({ "prompts.answer_permission": answer });
  const laptop = computer({
    id: "a",
    name: "laptop",
    methods: ["prompts.answer_permission"],
    prompts: [prompt("p", "Build")],
  });
  const state = { computers: [laptop], currentId: "a" };
  await show(state, { send }, "takeover", hosts);
  await wait(1000);
  const pressAndSee = async (code: string, message: string) => {
    answer.mockRejectedValueOnce({ code, message });
    await press("Allow once");
    return document.body.textContent;
  };
  expect(await pressAndSee("not_found", "It's gone.")).not.toContain(
    "your answer",
  );
  expect(host.askedFor("prompts.answer_permission")).toEqual([
    { promptId: "p", isApproved: true },
  ]);
  expect(send).not.toHaveBeenCalled();
  expect(await pressAndSee("no_answer", "The connection was lost.")).toContain(
    "Your answer may not have reached laptop. The connection was lost.",
  );
  expect(await pressAndSee("not_connected", "Not connected.")).toContain(
    "Not connected to laptop, so your answer wasn't sent.",
  );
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
  await on({ name: "laptop", methods: [], topics: ["board"] });
  await sees("Update AI Leash on laptop to change its tasks from here.");
  // The task stays; its board can't be asked for at all.
  await on({ name: "laptop", methods: [], topics: [] });
  await press("Back");
  await sees("Update AI Leash on laptop to see its boards from here.");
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
  const answer = vi.fn(async () => ({}));
  const { host, hosts } = fakeComputer({ "prompts.answer_permission": answer });
  const asks = prompt("a", "Resize the photos");
  const plan = {
    ...asks,
    request: { ...asks.request, kind: "plan" },
  } as typeof asks;
  const laptop = computer({ id: "laptop", name: "laptop", prompts: [plan] });
  const on = (methods: string[]) =>
    show(
      { computers: [{ ...laptop, methods }], currentId: "laptop" },
      { send },
      "takeover",
      hosts,
    );
  // Answered by the notification service, which has no room for it.
  await on([]);
  await wait(1000);
  expect(text()).toContain("Approve");
  expect(text()).not.toContain("Reject with feedback");

  await on(["prompts.answer_permission"]);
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
  expect(host.askedFor("prompts.answer_permission")).toEqual([
    { promptId: "a", isApproved: false, feedback: "Keep the originals" },
  ]);
  expect(send).not.toHaveBeenCalled();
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
  vi.spyOn(hosts("demo").host, "request").mockRejectedValueOnce(
    new Error("No room"),
  );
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
  // The list has a sheet of that name too.
  const options = 'button[aria-label="Thread options"]';
  await eventually(() => expect(page.querySelector(options)).toBeTruthy());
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

it("has the agent clean up before its thread is deleted", async () => {
  const feed = "Add an RSS feed";
  const ask = async () => {
    await hold(feed);
    await tap("Delete thread", dialog() as HTMLElement);
    await asked("It left something to clean up.");
  };
  await ask();
  await press("Have the agent clean up", dialog() as HTMLElement);
  await eventually(() => expect(dialog()).toBeNull());
  expect(isListed(feed)).toBe(true);
  await ask();
  await press("Delete anyway", dialog() as HTMLElement);
  await eventually(() => expect(isListed(feed)).toBe(false));
});

it("asks before a thread is done with something left to clean up", async () => {
  const feed = "Add an RSS feed";
  await hold(feed);
  await tap("Cleanup…", dialog() as HTMLElement);
  await asked("This thread left something to clean up.");
  await act(async () => window.history.back());
  await eventually(() => expect(dialog()).toBeNull());

  const finish = async () => {
    await hold(feed);
    await tap("Mark as done", dialog() as HTMLElement);
    await asked("Clean up before it's done?");
    expect(dialog()?.textContent).toContain("left something to clean up");
  };
  await finish();
  const asks = watchRequests();
  await press("Have the agent clean up", dialog() as HTMLElement);
  await eventually(() => expect(dialog()).toBeNull());
  expect(asks).toHaveBeenCalledWith(
    "threads.send",
    expect.objectContaining({
      threadId: "demo-feed",
      text: expect.stringContaining("`set_needs_cleanup`"),
    }),
  );
  expect(isListed(feed)).toBe(true);
  await finish();
  await press("Mark as done anyway", dialog() as HTMLElement);
  await isHome();
  await eventually(() => expect(isListed(feed)).toBe(false));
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
  await wait(8000);
  expect(text()).toContain(
    "This is the demo, so there's no agent to read that.",
  );
  await press("Back");
  await sees("It waited 50 ms for three uploads");
  await openPicker("Tools");
  await eventually(() => expect(dialog()?.textContent).toContain("Why 50 ms?"));
});

it("quotes into a thread's message, and into its side thread", async () => {
  await tap("Fix the flaky upload test");
  await sees("It waited 50 ms for three uploads");
  await select("It waited 50 ms for three uploads");
  await press("Quote");
  await eventually(() => expect(boxText()).toMatch(/^> .*It waited 50 ms/s));

  await select("It waited 50 ms for three uploads");
  await press("Side thread");
  await sees("Ask a quick side question");
  await eventually(() => expect(boxText()).toMatch(/^> .*It waited 50 ms/s));
  const side = window.location.hash;
  // Nor any of the checkout's tools, as on the desktop.
  await press("Tools");
  await eventually(() => expect(dialog()).toBeTruthy());
  expect(dialog()?.textContent).not.toMatch(/Diff|Files|Branch/);
  await act(async () => window.history.back());
  await eventually(() => expect(dialog()).toBeNull());
  // One of its own can't have any.
  await say("Why?");
  await sees("Running for");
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
    hosts("demo").streams.setError(threadId, "The provider is overloaded"),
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
  const asks = watchRequests();
  await press("Stop sub-agent", dialog() as HTMLElement);
  expect(asks.mock.calls.filter(([m]) => m === "threads.stop")).toHaveLength(1);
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
  await press("Back");
  await sees("· 2 sub-agents");
  await openPicker("Tools");
  await tap("Look for a way to measure pages, Finished");
  await sees("haiku");
  await openPicker("Thread options");
  await tap("Delete sub-agent", dialog() as HTMLElement);
  await asked("Delete sub-agent?");
  await press("Delete", dialog() as HTMLElement);
  await sees("· 2 sub-agents");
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

it("says why nothing can be done to a thread", async () => {
  const on = (changes: Partial<ComputerLink>) =>
    show({ computers: [computer({ id: "a", ...changes })], currentId: "a" });
  await on({ name: "laptop", access: { level: "read" } });
  await hold("Fix the flaky upload test");
  await asked("This phone can only read. Give it Read & write on laptop");
  expect(dialog()?.querySelector("[role=option]")).toBeNull();
  // Clearing and picking came before the rest.
  await on({ name: "laptop", methods: ["threads.send"], topics: [] });
  await asked("Update AI Leash on laptop to rename, finish or delete threads");
  expect(dialog()?.textContent).toContain("Clear history");
  expect(dialog()?.textContent).not.toContain("Mark as done");
});

it("loads done threads as they're looked at, and as many once it's connected again", async () => {
  const { host, begin, listed } = await withDoneThreads();
  expect(host.askedFor("threads.list")).toEqual([]);
  await tap("Done");
  await eventually(() => expect(listed()).toEqual([1, 2, 3, 4, 5]));
  expect(host.askedFor("threads.list")).toEqual([
    { cursor: "2" },
    { cursor: "4" },
  ]);
  await tap("Show all");
  await eventually(() => expect(listed()).toEqual([1, 2, 3, 4, 5, 6, 7]));
  await begin();
  await eventually(() => expect(listed()).toEqual([1, 2, 3, 4, 5, 6, 7]));
});

it("says when done threads can't be loaded, and tries again", async () => {
  const { host, listed } = await withDoneThreads();
  const list = host.answers["threads.list"];
  delete host.answers["threads.list"];
  await tap("Done");
  await tap("Show all");
  await sees("Couldn't load them. Try again");
  host.answers["threads.list"] = list;
  await tap("Couldn't load them. Try again");
  await eventually(() => expect(listed().length).toBeGreaterThan(1));
});

it("finds a done thread that isn't loaded, and shows it after a new connection", async () => {
  const { host, begin, done, listed } = await withDoneThreads({
    "threads.search": () => ({ threads: [done(8)] }),
    "threads.find": () => ({ thread: done(8) }),
  });
  await press("Search");
  await eventually(() => expect(dialog()).not.toBeNull());
  await typeName("old 8");
  await asked("Old 8");
  expect(host.askedFor("threads.search")).toEqual([{ query: "old 8" }]);
  // It would leave a gap there.
  expect(listed()).not.toContain(8);
  await tap("Old 8", dialog() as HTMLElement);
  await sees("Old 8");
  expect(host.askedFor("threads.find")).toEqual([]);
  await begin();
  await eventually(() =>
    expect(host.askedFor("threads.find")).toEqual([{ handle: "done-8" }]),
  );
  await sees("Old 8");
});

it("says when a search couldn't reach every done thread", async () => {
  await withDoneThreads();
  await press("Search");
  await eventually(() => expect(dialog()).not.toBeNull());
  await typeName("old");
  await asked("Not all done threads could be searched.");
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
  await on({ name: "laptop", methods: ["threads.send"] });
  await act(async () => window.history.back());
  await eventually(() => expect(dialog()).toBeNull());
  await openStrip("Usage limit reached");
  await asked("Update AI Leash on laptop to resume threads from here.");
});

/** What "Copy output" then puts on the clipboard. */
async function copiedOutput() {
  const copyText = vi.fn(async (_: string) => {});
  await act(async () => {
    root.render(
      <UiRoot host={createStaticUiHost({ copyText })}>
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
  const copied = () => copyText.mock.lastCall?.[0] ?? "";
  const output = async () => {
    await press("Copy output");
    return copied();
  };
  return Object.assign(output, { copied });
}

const fill = (label: string, value: string) =>
  act(async () => {
    const input = [...(dialog()?.querySelectorAll("input") ?? [])].find((i) =>
      i.labels?.[0]?.textContent?.startsWith(label),
    );
    if (!input) throw new Error(`No field "${label}" in: ${text()}`);
    const { set } = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    ) as PropertyDescriptor;
    set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

const openTool = async (tool: string) => {
  await eventually(() =>
    expect(page.querySelector('button[aria-label^="Tools"]')).toBeTruthy(),
  );
  await openPicker("Tools");
  await tap(tool, dialog() as HTMLElement);
};

it("runs and stops an Action, and shows what it says", async () => {
  await tap("Speed up the checkout page");
  const output = await copiedOutput();
  await openTool("Actions");
  await sees("npm run dev");
  await press("Run action");
  await eventually(() =>
    expect(window.location.hash).toMatch(/^#output.*action=demo-test/),
  );
  await eventually(async () => expect(text()).toContain("Stop action"));
  await vi.waitFor(async () => {
    await wait(100);
    expect(await output()).toContain("10 passed");
  });
  expect(await output()).toContain("$ npm test");
  await press("Stop action");
  await eventually(() => expect(text()).toContain("Run action"));
  await press("Back");
  await eventually(() =>
    expect(window.location.hash).toMatch(/^#actions.id=demo-checkout/),
  );
});

it("adds, edits and deletes an Action", async () => {
  await tap("Speed up the checkout page");
  await openTool("Actions");
  await sees("npm run dev");
  await press("Add action");
  await eventually(() => expect(dialog()).toBeTruthy());
  await fill("Name", "lint");
  await fill("Command", "pnpm lint");
  await press("Add", dialog() as HTMLElement);
  await eventually(() => expect(dialog()).toBeNull());
  await sees("pnpm lint");

  await press("lint options");
  await eventually(() => expect(dialog()).toBeTruthy());
  await tap("Edit", dialog() as HTMLElement);
  await eventually(() => expect(window.location.hash).toContain("sheet=edit"));
  await fill("Command", "pnpm lint --fix");
  await press("Save", dialog() as HTMLElement);
  await eventually(() => expect(dialog()).toBeNull());
  await sees("pnpm lint --fix");

  await press("lint options");
  await eventually(() => expect(dialog()).toBeTruthy());
  await tap("Delete", dialog() as HTMLElement);
  await eventually(() => expect(text()).not.toContain("pnpm lint"));
  expect(dialog()).toBeNull();
});

it("leaves the output of an Action that's deleted from it", async () => {
  await tap("Speed up the checkout page");
  await openTool("Actions");
  await tap("dev, Running", page);
  await eventually(() => expect(window.location.hash).toMatch(/^#output/));
  await press("dev options");
  await eventually(() => expect(dialog()).toBeTruthy());
  await tap("Delete", dialog() as HTMLElement);
  await eventually(() => expect(window.location.hash).toMatch(/^#actions/));
  expect(text()).not.toContain("npm run dev");
});

it("shows what an agent's background terminal says, and stops it", async () => {
  await tap("Speed up the checkout page");
  const output = await copiedOutput();
  await openTool("Terminals");
  await sees("Started by the agent");
  await tap("Dev server, Running", page);
  await eventually(() => expect(window.location.hash).toMatch(/^#output/));
  await vi.waitFor(async () => {
    await wait(100);
    expect(await output()).toContain("localhost:5173");
  });
  await press("Stop terminal");
  await eventually(() => expect(text()).not.toContain("Stop terminal"));
  await press("Back");
  await sees("Started by the agent");
  expect(hasRow("Dev server, Stopped")).toBeTruthy();
});

it("opens a background terminal from what runs under its thread", async () => {
  await tap("Speed up the checkout page");
  await openStrip("2 sub-agents and 1 background terminal running");
  await tap("Dev server", dialog() as HTMLElement);
  await eventually(() => expect(window.location.hash).toMatch(/^#output/));
  await press("Back");
  await eventually(() => expect(window.location.hash).toMatch(/^#thread/));
  expect(dialog()).toBeNull();
});

/** The chip of a terminal a sent message mentions, once it's a button. */
const mentionChip = () =>
  [...page.querySelectorAll<HTMLElement>("[data-transcript] button")].find(
    (b) => b.textContent === "Dev server",
  );

it("opens a terminal a message mentions, unless the phone only reads", async () => {
  await tap("Speed up the checkout page");
  await eventually(() => expect(mentionChip()).toBeTruthy());
  await act(async () => mentionChip()?.click());
  await eventually(() => expect(window.location.hash).toMatch(/^#output/));
  await press("Back");
  await eventually(() => expect(window.location.hash).toMatch(/^#thread/));

  await show({ computers: [computer({ access: { level: "read" } })] });
  await eventually(() => expect(mentionChip()).toBeUndefined());
  await sees("it's running in");
});

it("lets a phone that only reads neither run Actions nor see terminals", async () => {
  await tap("Speed up the checkout page");
  await show({ computers: [computer({ access: { level: "read" } })] });
  await openTool("Actions");
  await sees("npm run dev");
  expect(text()).toContain("This phone can only read");
  expect(text()).not.toContain("Add action");
  expect(page.querySelector('[aria-label="Run action"]')).toBeNull();
  await press("Back");
  await openTool("Terminals");
  await sees("Give it Read & write on");
  expect(text()).not.toContain("Started by the agent");
});

/** The xterm that's open, as the desktop's is typed into. */
const typeInShell = (keys: string) =>
  act(async () => {
    const input = page.querySelector<HTMLTextAreaElement>(".xterm textarea");
    if (!input) throw new Error(`No terminal in: ${text()}`);
    for (const key of keys) {
      const enter = key === "\r";
      input.dispatchEvent(
        new KeyboardEvent(enter ? "keydown" : "keypress", {
          key: enter ? "Enter" : key,
          keyCode: enter ? 13 : key.charCodeAt(0),
          charCode: enter ? 0 : key.charCodeAt(0),
          bubbles: true,
          cancelable: true,
        }),
      );
      input.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true }));
    }
  });

const openShellScreen = async () => {
  await tap("Speed up the checkout page");
  const output = await copiedOutput();
  await openTool("Terminals");
  await sees("Started by the agent");
  await press("New terminal");
  await eventually(() => expect(window.location.hash).toMatch(/^#shell/));
  return async () => {
    await openPicker("Terminal options");
    await tap("Copy output", dialog() as HTMLElement);
    await eventually(() => expect(dialog()).toBeNull());
    return output.copied();
  };
};

const says = (output: () => Promise<string>, words: string) =>
  vi.waitFor(async () => {
    await wait(100);
    expect(await output()).toContain(words);
  });

it("opens a shell, types into it and keeps it until it's closed", async () => {
  const output = await openShellScreen();
  await sees("~/code/studio");
  await typeInShell("ls\r");
  await says(output, "package.json");

  // Ctrl goes with the next key, and then lets go.
  await typeInShell("abc");
  await press("Ctrl");
  await typeInShell("c");
  await says(output, "abc^C");
  expect(
    page.querySelector('[aria-pressed="true"]')?.textContent ?? "",
  ).not.toContain("Ctrl");

  await press("Back");
  await eventually(() => expect(hasRow("~/code/studio")).toBeTruthy());
  expect(text()).toContain("Yours");
  await press("Close terminal");
  await eventually(() => expect(text()).not.toContain("Yours"));
});

it("names a shell, and closes it from its menu", async () => {
  await openShellScreen();
  await sees("~/code/studio");
  await openPicker("Terminal options");
  await tap("Rename terminal…", dialog() as HTMLElement);
  await eventually(() => expect(window.location.hash).toContain("rename"));
  await fill("Name", "Server");
  await press("Save", dialog() as HTMLElement);
  await eventually(() => expect(dialog()).toBeNull());
  await sees("Server");
  await press("Back");
  await eventually(() => expect(hasRow("Server")).toBeTruthy());
  await tap("Server", page);
  await eventually(() => expect(window.location.hash).toMatch(/^#shell/));
  await openPicker("Terminal options");
  await tap("Close terminal", dialog() as HTMLElement);
  await eventually(() => expect(window.location.hash).toMatch(/^#terminals/));
  expect(hasRow("Server")).toBeNull();
});

it("lists a shell opened on another device, and leaves it when it's closed there", async () => {
  await tap("Speed up the checkout page");
  await openTool("Terminals");
  await sees("Started by the agent");
  expect(text()).not.toContain("Yours");
  const { host } = hosts(demo().id);
  const checkout = { projectId: "demo-studio" };
  await act(async () => {
    const terminalId = "desk-shell";
    await host.request("terminals.start", {
      terminalId,
      checkout,
      cols: 120,
      rows: 40,
    });
    await host.request("terminals.set_name", { terminalId, name: "Server" });
  });
  await eventually(() => expect(hasRow("Server")).toBeTruthy());

  await tap("Server", page);
  await eventually(() => expect(window.location.hash).toMatch(/^#shell/));
  await sees("~/code/studio");
  await act(() =>
    host.request("terminals.close", { terminalId: "desk-shell" }),
  );
  await eventually(() => expect(window.location.hash).toMatch(/^#terminals/));
  expect(hasRow("Server")).toBeNull();
});

it("says on Tools which Action runs, until none does", async () => {
  await tap("Speed up the checkout page");
  const tools = () =>
    page
      .querySelector('button[aria-label^="Tools"]')
      ?.getAttribute("aria-label");
  await eventually(() => expect(tools()).toBe("Tools: dev running"));
  await openTool("Actions");
  await sees("npm run dev");
  await press("Stop action");
  await press("Back");
  await eventually(() => expect(tools()).toBe("Tools"));
  await openPicker("Tools");
  expect(hasRow("Actions")).toBeTruthy();
});

it("says it on a board too", async () => {
  await openBoard();
  await eventually(() =>
    expect(
      page.querySelector('button[aria-label="Tools: dev running"]'),
    ).toBeTruthy(),
  );
});
