import { createFakeHost, type FakeHost } from "@ai-leash/client/testing";
import type { HostPreferences } from "@ai-leash/core/types";
import { createStaticUiHost } from "@ai-leash/ui/host";
import { useCharacterCopy, useCharacterTheme } from "@ai-leash/ui/primitives";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type ComputerHost, createComputerHost } from "./link/computerHosts";
import type { ComputerLink, HostLink, LinkState } from "./link/hostLink";
import { MobileUiRoot } from "./MobileUiRoot";

// A link whose state the test sets.
function fakeLink(initial: LinkState) {
  let state = initial;
  const listeners = new Set<() => void>();
  const link = {
    getState: () => state,
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  } as unknown as HostLink;
  const set = (next: LinkState) => {
    state = next;
    for (const fn of listeners) fn();
  };
  return { link, set };
}

const computer = (id: string, topics = ["preferences"]) =>
  ({
    id,
    phase: "connected",
    projects: [],
    threads: [],
    prompts: [],
    topics,
  }) as unknown as ComputerLink;

const fakes = new Map<string, FakeHost>();
const computers = new Map<string, ComputerHost>();
const hosts = (id: string) => {
  const known = computers.get(id);
  if (known) return known;
  const fake = createFakeHost();
  fakes.set(id, fake);
  const added = createComputerHost(fake, id);
  computers.set(id, added);
  return added;
};

// The computer tells its preferences, with this character.
const tell = (id: string, character?: string) =>
  act(async () =>
    fakes
      .get(id)
      ?.followers("preferences", {})
      .start({
        sideThreads: {},
        projectThreads: {},
        taskThreads: {},
        character,
      } satisfies HostPreferences),
  );

const linkState = (computers: ComputerLink[], currentId: string) =>
  ({ computers, currentId }) as unknown as LinkState;

// The root around a component that shows what the views below it see.
function rootShowingTheTheme(link: HostLink) {
  function Shown() {
    const { character, artwork } = useCharacterTheme();
    return (
      <p>
        {character?.name ?? "none"}|{artwork ? "art" : "no art"}|
        {useCharacterCopy().workingFor}
      </p>
    );
  }
  return (
    <MobileUiRoot link={link} hosts={hosts} host={createStaticUiHost()}>
      <Shown />
    </MobileUiRoot>
  );
}

let root: Root;
let page: HTMLElement;
const style = () => document.getElementById("ai-leash-character");

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  page = document.body.appendChild(document.createElement("div"));
  root = createRoot(page);
});

afterEach(async () => {
  await act(async () => root.unmount());
  fakes.clear();
  computers.clear();
  page.remove();
  style()?.remove();
  vi.unstubAllGlobals();
});

it("takes the theme of the computer on screen, as it changes", async () => {
  const { link, set } = fakeLink(
    linkState([computer("a"), computer("b")], "a"),
  );
  await act(async () => {
    root.render(rootShowingTheTheme(link));
  });
  expect(page.textContent).toBe("none|no art|Working for");
  await tell("a", "kuromi");
  expect(page.textContent).toBe("Kuromi|art|Working with a spark for");
  expect(style()?.textContent).toContain("--color-accent");

  await act(async () => set(linkState([computer("a"), computer("b")], "b")));
  await tell("b", undefined);
  expect(page.textContent).toBe("none|no art|Working for");
  expect(style()).toBeNull();
});

it("shows no theme for a computer from before preferences", async () => {
  const { link } = fakeLink(linkState([computer("a", [])], "a"));
  await act(async () => {
    root.render(rootShowingTheTheme(link));
  });
  expect(fakes.get("a")?.timesFollowed("preferences") ?? 0).toBe(0);
  expect(page.textContent).toBe("none|no art|Working for");
});
