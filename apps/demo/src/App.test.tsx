import { act } from "react";
import { createRoot, type Root as ReactRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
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
  [...document.querySelectorAll("button")].find((b) =>
    name.test(b.getAttribute("aria-label") ?? b.textContent ?? ""),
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

it.each(SCENES.map((s) => s.id))("shows %s at its end, framed", async (id) => {
  await show(id, { isEmbed: true, isStill: true });
  expect(text()).toContain("studio");
  expect(document.querySelector('[aria-label="Demo scenes"]')).toBeNull();
});
