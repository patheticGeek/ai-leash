import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type {
  Draft,
  DraftOf,
  DraftState,
  SaveDraftParams,
} from "../types/index.ts";
import { HostCallError } from "./client.ts";
import {
  createDrafts,
  DRAFT_SAVE_MS,
  type DraftStorage,
  type DraftsOptions,
  draftKeyOf,
  draftOfKey,
  importDraft,
} from "./drafts.ts";

// Core has no DOM types.
declare const setTimeout: (run: () => void, ms: number) => number;
declare const clearTimeout: (timer: number) => void;

const T = { threadId: "t" };
const P = { projectId: "p" };
const NONE = {};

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

type Host = DraftsOptions["host"];

/** Keeps drafts as the host does, and tells who follows. */
function fakeHost() {
  const all = new Map<string, Draft>();
  const followers = new Map<string, Set<(draft: Draft) => void>>();
  const save = async (params: SaveDraftParams): Promise<Draft> => {
    const key = draftKeyOf(params);
    const before = all.get(key);
    if (before && before.updatedAtMs >= params.updatedAtMs) return before;
    const { text, updatedAtMs, attachments = [], newWorktree } = params;
    const files = attachments.map((id) => ({
      id,
      kind: "file" as const,
      name: id,
      mime: "text/plain",
      size: 1,
    }));
    const draft = {
      text,
      updatedAtMs,
      ...(files.length && { attachments: files }),
      ...(newWorktree && { newWorktree }),
    };
    all.set(key, draft);
    for (const tell of followers.get(key) ?? []) tell(draft);
    return draft;
  };
  const subscribe = (
    of: DraftOf,
    onState: (state: DraftState) => void,
    onChanged: (draft: Draft) => void,
  ) => {
    const key = draftKeyOf(of);
    const here = followers.get(key) ?? new Set();
    followers.set(key, here.add(onChanged));
    void Promise.resolve().then(() => onState({ draft: all.get(key) }));
    return () => void here.delete(onChanged);
  };
  return { all, save, subscribe };
}

const settle = () => vi.advanceTimersByTimeAsync(0);
const pause = () => vi.advanceTimersByTimeAsync(DRAFT_SAVE_MS);

function setUp(
  overrides: Partial<ReturnType<typeof fakeHost>> = {},
  host = fakeHost(),
  storage = memory(),
) {
  const { save, subscribe } = { ...host, ...overrides };
  const request = vi.fn(async (_: string, params: SaveDraftParams) => ({
    draft: await save(params),
  }));
  const states: ((state: DraftState) => void)[] = [];
  const client = {
    request,
    subscribe(
      _: string,
      of: DraftOf,
      handlers: Parameters<Host["subscribe"]>[2],
    ) {
      const onState = handlers.onState as (state: DraftState) => void;
      states.push(onState);
      return subscribe(of, onState, (draft) =>
        handlers.onEvents([{ type: "changed", draft }] as never),
      );
    },
  } as unknown as Host;
  const drafts = createDrafts({
    host: client,
    storage,
    prefix: "d ",
    schedule: (run, ms) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
  });
  const write = (text: string, of: DraftOf = T) =>
    drafts.change(of, (d) => ({ ...d, text }));
  const saved = (of: DraftOf = T) => host.all.get(draftKeyOf(of));
  return { request, states, host, storage, drafts, write, saved };
}

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
});
afterEach(() => {
  vi.useRealTimers();
});

it("shows what's written at once, and saves it once typing pauses", async () => {
  const { request, drafts, write, saved, storage } = setUp();
  const seen: string[] = [];
  drafts.subscribe(T, () => seen.push(drafts.read(T).text));
  write("F");
  await vi.advanceTimersByTimeAsync(DRAFT_SAVE_MS - 1);
  write("Fix");
  expect(seen).toEqual(["F", "Fix"]);
  expect(storage.all.size).toBe(0);
  await pause();
  expect(request).toHaveBeenCalledTimes(1);
  expect(saved()?.text).toBe("Fix");
  // Sent: nothing of it stays, and the host knows it's gone.
  write("");
  await pause();
  expect(saved()?.text).toBe("");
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
  const offline = { save: () => Promise.reject(new Error("No connection")) };
  const first = setUp(offline);
  first.write("On the train");
  first.write("Later on", NONE);
  await pause();
  expect(first.drafts.read(T).text).toBe("On the train");
  expect(first.saved()).toBeUndefined();

  const next = setUp({}, first.host, first.storage);
  expect(next.drafts.read(T).text).toBe("On the train");
  await next.drafts.sync();
  expect(next.saved()?.text).toBe("On the train");
  expect(next.saved(NONE)?.text).toBe("Later on");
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
  const host = fakeHost();
  const { drafts, write, saved, states } = setUp(
    {
      save: (params) =>
        isOff ? Promise.reject(new Error("No connection")) : host.save(params),
    },
    host,
  );
  drafts.follow(T);
  await settle();
  write("Half a sen");
  await pause();
  isOff = false;
  states[0]({});
  await settle();
  expect(saved()?.text).toBe("Half a sen");
});

it("waits for a thread that's only starting, and drops a gone one's", async () => {
  const host = fakeHost();
  let isThere = false;
  const gone = new HostCallError({ code: "not_found", message: "It's gone." });
  const { drafts, write, saved, storage } = setUp(
    { save: (p) => (isThere ? host.save(p) : Promise.reject(gone)) },
    host,
  );
  write("And then");
  await pause();
  expect(drafts.read(T).text).toBe("And then");
  isThere = true;
  drafts.retry(T);
  await settle();
  expect(saved()?.text).toBe("And then");

  isThere = false;
  write("Never mind");
  await pause();
  await drafts.sync();
  expect(drafts.read(T).text).toBe("");
  expect(storage.all.size).toBe(0);
});

it("saves at once when the app is about to close", async () => {
  const { drafts, write, saved, storage } = setUp();
  write("Quick");
  drafts.flush();
  expect([...storage.all.keys()]).toEqual(["d thread:t"]);
  await settle();
  expect(saved()?.text).toBe("Quick");
});

it("isn't set back by an answer from before it was written on", async () => {
  const host = fakeHost();
  const answers: (() => void)[] = [];
  const { drafts, write, saved } = setUp(
    {
      save: async (params) => {
        const saved = await host.save(params);
        await new Promise<void>((resolve) => answers.push(resolve));
        // As from a computer whose clock is behind.
        return { ...saved, updatedAtMs: 500 };
      },
    },
    host,
  );
  drafts.follow(T);
  await settle();
  write("One");
  await pause();
  write("One two");
  answers.shift()?.();
  await settle();
  expect(drafts.read(T).text).toBe("One two");
  await pause();
  answers.shift()?.();
  await settle();
  expect(saved()?.text).toBe("One two");
  expect(drafts.read(T).text).toBe("One two");
});

it("hears of a later one while it saves", async () => {
  const host = fakeHost();
  let answer = () => {};
  const { drafts, write } = setUp(
    {
      save: async (params) => {
        const saved = await host.save(params);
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
  await host.save({ ...T, text: "Theirs", updatedAtMs: Date.now() + 5 });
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
  expect(saved(NONE)?.text).toBe("A new page");
  // One that only the host has so far.
  const q = { projectId: "q" };
  await host.save({ ...q, text: "Already here", updatedAtMs: 5 });
  await drafts.move(NONE, q);
  expect(drafts.read(q).text).toBe("Already here");
  expect(drafts.read(NONE).text).toBe("A new page");
});

it("keeps the worktree picked for a new thread, in that project's box", async () => {
  const { drafts, host, storage } = setUp();
  const newWorktree = { branch: "brave-otter", base: "main" };
  drafts.change(P, (d) => ({ ...d, newWorktree }));
  await pause();
  // With nothing written yet, too.
  expect(host.all.get(draftKeyOf(P))).toMatchObject({ text: "", newWorktree });
  expect(setUp({}, host, storage).drafts.read(P).newWorktree).toEqual(
    newWorktree,
  );
  drafts.change(P, (d) => ({ ...d, text: "Fix it" }));
  await drafts.move(P, NONE);
  await pause();
  expect(drafts.read(NONE)).toEqual({ text: "Fix it", attachments: [] });
  expect(drafts.read(P)).toEqual({
    text: "",
    attachments: [],
    newWorktree,
  });
});

it("forgets a deleted thread's without telling the host", async () => {
  const { request, drafts, write, storage } = setUp();
  write("Never mind");
  await pause();
  request.mockClear();
  write("Never m");
  drafts.forget(T);
  await pause();
  expect(request).not.toHaveBeenCalled();
  expect(drafts.read(T).text).toBe("");
  expect(storage.all.size).toBe(0);
});

it("leaves one alone that's only here in part", async () => {
  const { request, drafts, write, states } = setUp();
  drafts.follow(T);
  await settle();
  states[0]({ draft: { text: "A very", updatedAtMs: 5, isCut: true } });
  write("A very short one");
  await pause();
  expect(drafts.read(T)).toMatchObject({ text: "A very", isCut: true });
  expect(request).not.toHaveBeenCalled();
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
  await drafts.sync();
  expect(saved(T)).toEqual({ text: "Old", updatedAtMs: 1 });
  expect(saved(P)?.text).toBe("New");
  expect(saved(NONE)).toBeUndefined();
});
