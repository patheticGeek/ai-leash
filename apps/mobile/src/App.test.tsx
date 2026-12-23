import { createStaticUiHost } from "@ai-leash/ui/host";
import { UiRoot } from "@ai-leash/ui/shell";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "./App";
import { createBrowserLink } from "./link/browserLink";
import type { HostLink, LinkState } from "./link/hostLink";

// The whole app against the demo's script, without a phone.

let link: HostLink;
let root: Root;
let page: HTMLElement;

const text = () => page.textContent ?? "";
const press = (label: string) =>
  act(async () => {
    const buttons = [...page.querySelectorAll<HTMLElement>("button")];
    const button = buttons.find(
      (b) => (b.getAttribute("aria-label") ?? b.textContent) === label,
    );
    if (!button) throw new Error(`No button "${label}" in: ${text()}`);
    button.click();
  });
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  window.location.hash = "";
  link = createBrowserLink();
  page = document.body.appendChild(document.createElement("div"));
  root = createRoot(page);
  await act(async () => {
    root.render(
      <UiRoot host={createStaticUiHost()}>
        <App link={link} role="main" />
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
  expect(text()).toContain("Task 12: Speed up the checkout page");
});

it("takes over when an agent asks, and goes once it's answered", async () => {
  await act(() => link.setTakeover(true));
  await act(() => link.runDemoEvent("permission", 1000));
  expect(text()).not.toContain("An agent needs you");
  await wait(1000);
  expect(text()).toContain("An agent needs you");
  expect(text()).toContain("pnpm add sharp && pnpm build");

  // Past the moment a new prompt takes no taps.
  await wait(1000);
  await press("Allow once");
  await wait(100);
  expect(link.getState()?.prompts).toEqual([]);
  expect(text()).not.toContain("An agent needs you");

  await wait(5000);
  const thread = link.getState()?.threads.find((t) => t.id === "demo-checkout");
  expect(thread?.state).toBe("finished");
});

it("stays out of the way with the takeover off", async () => {
  await act(() => link.runDemoEvent("question", 0));
  await wait(0);
  expect(text()).not.toContain("An agent needs you");
  expect(text()).toContain("Asked a question");
});

it("comes back after losing the connection", async () => {
  await act(() => link.runDemoEvent("drop", 0));
  await wait(0);
  expect(text()).toContain("Can't reach studio-laptop");
  await wait(2000);
  expect(link.getState()?.phase).toBe("connected");
});

it("plays the rest of the demo's script", async () => {
  const state = (id: string) =>
    link.getState()?.threads.find((t) => t.id === id)?.state;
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
  await wait(1000);
  // Past the moment a new prompt takes no taps.
  await wait(1000);
  await press("Decline");
  expect(link.getState()?.prompts).toEqual([]);
  await wait(5000);
  expect(state("demo-search")).toBe("finished");
});

it("waits for the computer to accept", async () => {
  const disconnect = vi.fn(async () => {});
  const show = async (changes: Partial<LinkState>) => {
    const state = { ...link.getState(), ...changes } as LinkState;
    await act(async () => {
      root.render(
        <UiRoot host={createStaticUiHost()}>
          <App
            link={{ ...link, disconnect, getState: () => state }}
            role="main"
          />
        </UiRoot>,
      );
    });
  };
  const address = "192.168.1.20:4000";
  await show({ phase: "pairing", isDemo: false, address, host: null });
  expect(text()).toContain(`Connecting to ${address}…`);
  await show({ phase: "pairing", isDemo: false, address });
  expect(text()).toContain("Waiting for studio-laptop to accept…");
  await press("Cancel");
  expect(disconnect).toHaveBeenCalled();
  await show({ phase: "refused", detail: "studio-laptop declined" });
  expect(text()).toContain("studio-laptop declined");
  expect(text()).toContain("Found on your network");
});
