import type { DraftsApi } from "@ai-leash/core/host";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createFakeHost } from "../testing";
import {
  createDrafts,
  DRAFT_SAVE_MS,
  type DraftStorage,
  draftKeyOf,
  draftOfKey,
  importDraft,
} from "./index";

const T = { threadId: "t" };
const P = { projectId: "p" };
const NONE = { projectId: null };

function memory(): DraftStorage & { all: Map<string, string> } {
  const all = new Map<string, string>();
  return {
    all,
    getItem: (key) => all.get(key) ?? null,
    setItem: (key, value) => void all.set(key, value),
    removeItem: (key) => void all.delete(key),
    key: (i) => [...all.keys()][i] ?? null,
    get length() {
      return all.size;
    },
  };
}

const settle = () => vi.advanceTimersByTimeAsync(0);
const pause = () => vi.advanceTimersByTimeAsync(DRAFT_SAVE_MS);

function setUp(
  overrides: Partial<DraftsApi> = {},
  host = createFakeHost(),
  storage = memory(),
) {
  const api = { ...host.drafts, ...overrides };
  const drafts = createDrafts(api, () => storage, "d ");
  const write = (text: string, of: Parameters<typeof draftKeyOf>[0] = T) =>
    drafts.change(of, (d) => ({ ...d, text }));
  const saved = (of: object = T) => host.data.drafts[JSON.stringify(of)];
  return { api, host, storage, drafts, write, saved };
}

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
});
afterEach(() => {
  vi.useRealTimers();
});

it("shows what's written at once, and saves it once typing pauses", async () => {
  const { api, drafts, write, saved, storage } = setUp();
  const set = vi.spyOn(api, "set");
  const seen: string[] = [];
  drafts.subscribe(T, () => seen.push(drafts.read(T).text));
  write("F");
  await vi.advanceTimersByTimeAsync(DRAFT_SAVE_MS - 1);
  write("Fix");
  expect(seen).toEqual(["F", "Fix"]);
  expect(storage.all.size).toBe(0);
  await pause();
  expect(set).toHaveBeenCalledTimes(1);
  expect(saved().text).toBe("Fix");
  // Sent: nothing of it stays, and the host knows it's gone.
  write("");
  await pause();
  expect(saved()).toMatchObject({ text: "" });
  expect(storage.all.size).toBe(0);
});

it("takes what's written elsewhere, unless what's here is later", async () => {
  const here = setUp();
  const there = setUp({}, here.host);
  here.write("From here");
  await pause();
  const close = there.drafts.follow(T);
  await settle();
  expect(there.drafts.read(T).text).toBe("From here");
  const stop = here.drafts.follow(T);
  there.write("From there");
  await pause();
  expect(here.drafts.read(T).text).toBe("From there");

  // Both write before either is saved: the later one is on both.
  there.write("Earlier");
  await vi.advanceTimersByTimeAsync(10);
  here.write("Later");
  await pause();
  await settle();
  expect(here.drafts.read(T).text).toBe("Later");
  expect(there.drafts.read(T).text).toBe("Later");
  close();
  stop();
  here.write("Nobody hears this");
  await pause();
  expect(there.drafts.read(T).text).toBe("Later");
});

it("keeps what the host couldn't be given, over a restart too", async () => {
  const offline = { set: () => Promise.reject(new Error("No connection")) };
  const first = setUp(offline);
  first.write("On the train");
  first.write("Later on", NONE);
  await pause();
  expect(first.drafts.read(T).text).toBe("On the train");
  expect(first.saved()).toBeUndefined();

  const next = setUp({}, first.host, first.storage);
  expect(next.drafts.read(T).text).toBe("On the train");
  next.drafts.sync();
  await settle();
  expect(next.saved().text).toBe("On the train");
  expect(next.saved(NONE).text).toBe("Later on");
  // Something later was written elsewhere meanwhile: that wins.
  await vi.advanceTimersByTimeAsync(10);
  const other = setUp({}, first.host);
  other.write("At the desk");
  await pause();
  const last = setUp({}, first.host, first.storage);
  last.drafts.follow(T);
  await settle();
  expect(last.drafts.read(T).text).toBe("At the desk");
});

it("gives the host what's unsaved once it's back in reach", async () => {
  let isOff = true;
  const host = createFakeHost();
  const { drafts, write, saved } = setUp(
    {
      set: (of, draft) =>
        isOff
          ? Promise.reject(new Error("No connection"))
          : host.drafts.set(of, draft),
    },
    host,
  );
  drafts.follow(T);
  write("Half a sen");
  await pause();
  isOff = false;
  host.miss();
  await settle();
  expect(saved().text).toBe("Half a sen");
});

it("saves at once when the app is about to close", async () => {
  const { drafts, write, saved, storage } = setUp();
  write("Quick");
  drafts.flush();
  expect([...storage.all.keys()]).toEqual(["d thread:t"]);
  await settle();
  expect(saved().text).toBe("Quick");
});

it("isn't set back by an answer from before it was written on", async () => {
  const host = createFakeHost();
  const answers: (() => void)[] = [];
  const { drafts, write, saved } = setUp(
    {
      set: async (of, draft) => {
        const saved = await host.drafts.set(of, draft);
        await new Promise<void>((resolve) => answers.push(resolve));
        // As from a computer whose clock is behind.
        return { ...saved, updatedAt: 500 };
      },
    },
    host,
  );
  write("One");
  await pause();
  write("One two");
  answers.shift()?.();
  await settle();
  expect(drafts.read(T).text).toBe("One two");
  await pause();
  answers.shift()?.();
  await settle();
  expect(saved().text).toBe("One two");
  expect(drafts.read(T).text).toBe("One two");
});

it("hears of a later one while it saves", async () => {
  const host = createFakeHost();
  let answer = () => {};
  const { drafts, write } = setUp(
    {
      set: async (of, draft) => {
        const saved = await host.drafts.set(of, draft);
        await new Promise<void>((resolve) => {
          answer = resolve;
        });
        return saved;
      },
    },
    host,
  );
  drafts.follow(T);
  await settle();
  write("Mine");
  await pause();
  const later = { text: "Theirs", attachments: [], updatedAt: Date.now() + 5 };
  await host.drafts.set(T, later);
  answer();
  await settle();
  expect(drafts.read(T).text).toBe("Theirs");
});

it("moves a draft to another box, unless there's one", async () => {
  const { host, drafts, write, saved } = setUp();
  write("A new page", P);
  await drafts.move(P, NONE);
  expect(drafts.read(P).text).toBe("");
  expect(drafts.read(NONE).text).toBe("A new page");
  await pause();
  expect(saved(NONE).text).toBe("A new page");
  // One that only the host has so far.
  const there = { text: "Already here", attachments: [], updatedAt: 5 };
  await host.drafts.set({ projectId: "q" }, there);
  await drafts.move(NONE, { projectId: "q" });
  expect(drafts.read({ projectId: "q" }).text).toBe("Already here");
  expect(drafts.read(NONE).text).toBe("A new page");
});

it("forgets a deleted thread's without telling the host", async () => {
  const { api, drafts, write, storage } = setUp();
  write("Never mind");
  await pause();
  const set = vi.spyOn(api, "set");
  write("Never m");
  drafts.forget(T);
  await pause();
  expect(set).not.toHaveBeenCalled();
  expect(drafts.read(T).text).toBe("");
  expect(storage.all.size).toBe(0);
});

it("names whose a draft is both ways", () => {
  for (const of of [T, P, NONE]) expect(draftOfKey(draftKeyOf(of))).toEqual(of);
});

it("takes over what an app kept before, unless there's a newer one", async () => {
  const { drafts, storage, saved, write } = setUp();
  write("New", P);
  await pause();
  importDraft(storage, "d ", T, { text: "Old", attachments: [] });
  importDraft(storage, "d ", P, { text: "Old", attachments: [] });
  importDraft(storage, "d ", NONE, { text: "", attachments: [] });
  drafts.sync();
  await settle();
  expect(saved(T)).toMatchObject({ text: "Old", updatedAt: 1 });
  expect(saved(P)).toMatchObject({ text: "New" });
  expect(saved(NONE)).toBeUndefined();
});
