import { messageText } from "@ai-leash/ui/testing";
import { act } from "react";
import { createRoot, type Root as ReactRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDirector, type Director } from "./playback/director";
import { createFakeClock } from "./playback/fakeClock";
import { EPOCH, SCENES } from "./playback/scenes";
import { Root } from "./Root";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let root: ReactRoot;
let director: Director;

async function show(scene: string, { isEmbed = false, isStill = false } = {}) {
  const { clock, advance } = createFakeClock();
  director = createDirector({
    scenes: SCENES,
    clock,
    epoch: EPOCH,
    pinned: scene,
    isStill,
  });
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(<Root director={director} isEmbed={isEmbed} />),
  );
  return (ms: number) => act(async () => advance(ms));
}

const text = () => document.body.textContent ?? "";
const button = (name: RegExp) =>
  [...document.querySelectorAll<HTMLElement>('button, [role="button"]')].find(
    (b) => name.test(b.getAttribute("aria-label") ?? b.textContent ?? ""),
  );

// A crash is caught by the root's boundary, which reports it here.
beforeEach(() => {
  vi.spyOn(console, "error");
});
afterEach(async () => {
  expect(console.error).not.toHaveBeenCalled();
  await act(async () => root.unmount());
  director.dispose();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

it("plays a scene through the real views", async () => {
  const advance = await show("agent");
  expect(text()).toContain("What should the agent work on?");
  expect(button(/^Pause$/)).toBeDefined();

  await advance(13_000);
  // The latest message, with the ones before it behind "Earlier steps".
  expect(text()).toContain("Now the tests.");
  expect(text()).toContain("Earlier steps");
  expect(text()).not.toContain("A sub-agent can review accessibility");
  expect(text()).toContain("1 sub-agent running");
  const allow = button(/Allow once/);
  expect(allow).toBeDefined();

  // The visitor can answer for the script.
  await act(async () => allow?.click());
  expect(button(/Allow once/)).toBeUndefined();
  await advance(12_000);
  expect(text()).toContain("The welcome flow is ready for you to look at");
  expect(text()).toContain("src/styles/welcome.css");
});

it("opens and folds a finished turn's work", async () => {
  const advance = await show("agent");
  await advance(19_000);
  const worked = () => button(/Worked for/)?.getAttribute("aria-expanded");
  expect(worked()).toBe("false");
  await advance(2000);
  expect(worked()).toBe("true");
  await advance(3000);
  expect(worked()).toBe("false");
});

it("reviews a turn's changes, on a line and on a range", async () => {
  const advance = await show("review");
  expect(text()).toContain("Search now ignores case");
  await advance(3500);
  const form = document.querySelector<HTMLTextAreaElement>(
    'textarea[placeholder="Leave a comment for the agent"]',
  );
  expect(form?.value).toBe("Five is too few. Show eight.");
  expect(text()).toContain("Comment on line 3");
  expect(button(/Send review/)).toBeUndefined();
  await advance(4500);
  expect(text()).toContain("Comment on lines 8–11");
  await advance(1000);
  expect(text()).toContain("src/search/suggest.ts:3");
  expect(text()).toContain("src/search/suggest.ts:8–11");
  // The visitor can send it for the script.
  await act(async () => button(/Send review \(2\)/)?.click());
  expect(button(/Send review/)).toBeUndefined();
  expect(text()).toContain("Code review: 2 comments.");
});

it("starts a task on the board", async () => {
  const advance = await show("board");
  const card = () =>
    document
      .querySelector('[aria-label^="Task 4: "]')
      ?.getAttribute("aria-label");
  expect(card()).toBe("Task 4: Add keyboard shortcuts");
  await advance(6500);
  expect(card()).toBe("Task 4: Add keyboard shortcuts, a thread is working");
});

it("types into the command palette", async () => {
  const advance = await show("palette");
  // A step at a time, as it plays.
  for (let ms = 0; ms < 3500; ms += 50) await advance(50);
  const input = document.querySelector<HTMLInputElement>("dialog input");
  expect(input?.value).toBe("wel");
  expect(document.querySelector("dialog")?.textContent).not.toContain(
    "Open Diff",
  );
});

it.each([
  [true, false],
  [false, true],
])("framed (%s), Tab leaves the palette open: %s", async (isEmbed, isOpen) => {
  const advance = await show("palette", { isEmbed });
  for (let ms = 0; ms < 3500; ms += 50) await advance(50);
  const input = document.querySelector("dialog input");
  await act(async () =>
    input?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Tab", bubbles: true }),
    ),
  );
  expect(document.querySelector("dialog[open]") !== null).toBe(isOpen);
});

it("mentions a thread dragged onto the message box", async () => {
  const advance = await show("connected-threads");
  const draft = () => {
    const box = document.querySelector(
      '[role="textbox"][aria-label="Message"]',
    );
    return box ? messageText(box) : undefined;
  };
  // The chip a drop would add, while the row is over the box.
  const ghost = () => document.querySelector(".al-drop-ghost")?.textContent;
  await advance(2500);
  expect(ghost()).toBeUndefined();
  await advance(1500);
  expect(ghost()).toContain("How drafts should save");
  await advance(1000);
  expect(ghost()).toBeUndefined();
  expect(draft()).toContain("@thread:3f9c2a71 ");

  await advance(2000);
  // Sent, the token is a chip with the thread's name.
  expect(draft()).toBe("");
  expect(text()).not.toContain("@thread:");
});

it("shows the terminal and Browser tab a message mentions as chips", async () => {
  const advance = await show("agent");
  const box = () =>
    document.querySelector('[role="textbox"][aria-label="Message"]');
  // Typed, not yet sent.
  await advance(2600);
  for (const title of ["Dev server", "Welcome to Studio"]) {
    expect(box()?.textContent).toContain(title);
  }
  await advance(1000);
  expect(box()?.textContent).not.toContain("Dev server");
  for (const title of ["Dev server", "Welcome to Studio"]) {
    expect(text()).toContain(title);
  }
  expect(text()).not.toContain("@terminal:");
  expect(text()).not.toContain("@browser:");
});

it("moves a thread to other agents, with its history or a note", async () => {
  const advance = await show("switch-agents");
  const model = () => button(/^(Claude Code|GitHub Copilot|Antigravity)$/);
  expect(model()?.textContent).toContain("Claude Code");
  await advance(3000);
  expect(
    document.querySelector<HTMLInputElement>(
      'input[placeholder="Search models..."]',
    )?.value,
  ).toBe("cop");
  await advance(4000);
  expect(model()?.getAttribute("aria-expanded")).not.toBe("true");
  // Copilot takes the history itself, so there's no note.
  expect(text()).toContain("Claude Code → GitHub Copilot");
  expect(text()).not.toContain("handoff");
  await advance(11_000);
  expect(text()).toContain(
    "GitHub Copilot → Antigravity · Generating handoff…",
  );
  await advance(4000);
  expect(text()).toContain("GitHub Copilot → Antigravity · Handoff note");
  expect(text()).toContain("nothing covers this order with a test yet");
});

it("takes the phone over when the agent needs an answer", async () => {
  const advance = await show("distraction-killer");
  const phone = () => document.querySelector('[aria-label="Phone"]');
  const isTakenOver = () =>
    phone()?.textContent?.includes("An agent needs you") ?? false;
  const press = (label: string) =>
    act(async () => {
      const pressed = [...(phone()?.querySelectorAll("button") ?? [])].find(
        (b) => b.textContent === label,
      );
      expect(pressed, label).toBeDefined();
      pressed?.click();
    });
  // What covered the phone stays until it has left, which happy-dom doesn't
  // animate.
  const leave = () =>
    act(async () => {
      const cover = phone()?.querySelector("[inert]");
      expect(cover).not.toBeNull();
      cover?.dispatchEvent(new Event("animationend", { bubbles: true }));
    });

  expect(phone()).toBeNull();
  await advance(5000);
  expect(phone()).not.toBeNull();
  expect(isTakenOver()).toBe(false);
  await advance(4000);
  expect(isTakenOver()).toBe(true);

  // Put off, it still waits in the thread, and the next one takes over again.
  await press("Not now");
  await leave();
  expect(isTakenOver()).toBe(false);
  expect(button(/Allow once/)).toBeDefined();
  await advance(8000);
  expect(isTakenOver()).toBe(true);
  expect(phone()?.textContent).toContain(
    "Which version should this release be",
  );

  // Its buttons take no tap until it has been up for a moment.
  await act(() => new Promise((resolve) => setTimeout(resolve, 450)));
  await press("Submit");
  await leave();
  expect(isTakenOver()).toBe(false);
  expect(text()).not.toContain("goes on with its own answer");
  await advance(5000);
  expect(phone()?.textContent).toContain("Finished");
});

it("renders the mockups live, and takes either choice", async () => {
  const advance = await show("mockups");
  await advance(9000);
  expect(
    document.querySelectorAll('iframe[title="HTML preview"]'),
  ).toHaveLength(2);
  await act(async () => button(/Build Clean desk/)?.click());
  expect(text()).toContain("This demo goes on with the other");
  expect(text()).toContain("Build Starters.");
});

describe("on a phone", () => {
  const resize = (width: number, height: number) =>
    (
      window as unknown as {
        happyDOM: {
          setViewport(size: { width: number; height: number }): void;
        };
      }
    ).happyDOM.setViewport({ width, height });
  beforeEach(() => resize(350, 606));
  afterEach(() => resize(1024, 768));
  const pane = () =>
    button(/Uncommitted changes/) ? "diff" : button(/Attach/) ? "thread" : null;

  it("shows one pane, the one the script is in", async () => {
    const advance = await show("review");
    expect(text()).not.toContain("studio");
    expect(pane()).toBe("thread");
    await advance(3500);
    expect(pane()).toBe("diff");
    await advance(6000);
    // Back in time to see the review sent.
    expect(pane()).toBe("thread");
    expect(button(/Send review \(2\)/)).toBeDefined();
  });

  it("lets the visitor switch panes", async () => {
    await show("agent");
    expect(pane()).toBe("thread");
    await act(async () => button(/side panel/i)?.click());
    expect(pane()).not.toBe("thread");
    await act(async () => button(/side panel/i)?.click());
    expect(pane()).toBe("thread");
  });
});

it.each(SCENES.map((s) => s.id))("shows %s at its end, framed", async (id) => {
  await show(id, { isEmbed: true, isStill: true });
  expect(text()).toContain("studio");
  expect(document.querySelector('[aria-label="Demo scenes"]')).toBeNull();
});
