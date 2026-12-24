import type { Entry } from "@ai-leash/core/transcript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const loadThreadHistory = vi.fn();
vi.mock("../../lib/tauriApi", () => ({ api: { loadThreadHistory } }));

let entries: Entry[] = [];
vi.mock("../../store", () => ({
  useAppStore: {
    getState: () => ({
      setSubAgentEntries: (_: string, update: (prev: Entry[]) => Entry[]) => {
        entries = update(entries);
      },
    }),
  },
}));

const isSubAgentFollowed = vi.fn(() => false);
vi.mock("./threadStreams", () => ({ threadStreams: { isSubAgentFollowed } }));

const { REFRESH_MS, syncSubAgentTranscript } = await import(
  "./subAgentTranscript"
);

const row = (id: number, role: string, content: string) => ({
  id,
  role,
  content,
  toolCalls: null,
  createdAt: id,
  durationSeconds: null,
  fromThreadId: null,
  attachments: [],
  notice: null,
  turnReport: null,
});
const PROMPT = row(1, "user", "Look around");
const REPLY = row(2, "assistant", "Looking");
const FOLLOW_UP = row(3, "user", "And the tests?");

const texts = () =>
  entries.map((e) => (e.kind === "text" ? e.content : e.kind));
const settle = () => vi.advanceTimersByTimeAsync(0);
const refresh = () => vi.advanceTimersByTimeAsync(REFRESH_MS);

let stop = () => {};
const onLoad = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  isSubAgentFollowed.mockReturnValue(false);
  loadThreadHistory.mockReset();
  entries = [];
});
afterEach(() => {
  stop();
  vi.useRealTimers();
});

describe("syncSubAgentTranscript", () => {
  it("reads one that runs unfollowed again and again, until stopped", async () => {
    // What was on screen before its thread was closed is out of date.
    entries = [{ kind: "text", role: "user", content: "Look around", time: 0 }];
    loadThreadHistory.mockResolvedValue([PROMPT, REPLY]);
    stop = syncSubAgentTranscript("sub", "running", onLoad);
    await settle();
    expect(texts()).toEqual(["Look around", "Looking"]);

    // Nothing new: the very same entries, so nothing renders again.
    const before = entries;
    await refresh();
    expect(loadThreadHistory).toHaveBeenCalledTimes(2);
    expect(entries).toBe(before);

    loadThreadHistory.mockResolvedValue([PROMPT, REPLY, FOLLOW_UP]);
    await refresh();
    expect(texts()).toEqual(["Look around", "Looking", "And the tests?"]);
    expect(entries[0]).toBe(before[0]);

    stop();
    await refresh();
    expect(loadThreadHistory).toHaveBeenCalledTimes(3);
  });

  it("leaves a followed one to its events, until they stop", async () => {
    isSubAgentFollowed.mockReturnValue(true);
    entries = [
      { kind: "text", role: "user", content: "Look around", time: 0 },
      { kind: "text", role: "assistant", content: "Looking at it", time: 0 },
    ];
    loadThreadHistory.mockResolvedValue([PROMPT, REPLY]);
    stop = syncSubAgentTranscript("sub", "running", onLoad);
    await settle();
    await refresh();
    expect(loadThreadHistory).toHaveBeenCalledTimes(1);
    expect(texts()).toEqual(["Look around", "Looking at it"]);

    isSubAgentFollowed.mockReturnValue(false);
    loadThreadHistory.mockResolvedValue([PROMPT, REPLY, FOLLOW_UP]);
    await refresh();
    expect(texts()).toEqual(["Look around", "Looking", "And the tests?"]);
  });

  it("reads a finished one once, over what was live", async () => {
    isSubAgentFollowed.mockReturnValue(true);
    entries = [{ kind: "text", role: "user", content: "Look around", time: 0 }];
    loadThreadHistory.mockResolvedValue([PROMPT, REPLY]);
    stop = syncSubAgentTranscript("sub", "done", onLoad);
    await settle();
    expect(texts()).toEqual(["Look around", "Looking"]);
    await refresh();
    expect(loadThreadHistory).toHaveBeenCalledTimes(1);
  });

  it("waits for a slow read, and drops one that comes after the stop", async () => {
    let answer = (_: unknown) => {};
    loadThreadHistory.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    stop = syncSubAgentTranscript("sub", "running", onLoad);
    await refresh();
    await refresh();
    expect(loadThreadHistory).toHaveBeenCalledTimes(1);
    stop();
    answer([PROMPT]);
    await settle();
    expect(entries).toEqual([]);
    expect(onLoad).not.toHaveBeenCalled();
  });

  it("says why the first read failed, and recovers with the next", async () => {
    loadThreadHistory.mockRejectedValueOnce("no disk");
    loadThreadHistory.mockResolvedValue([PROMPT]);
    stop = syncSubAgentTranscript("sub", "running", onLoad);
    await settle();
    expect(onLoad).toHaveBeenLastCalledWith("no disk");
    await refresh();
    expect(onLoad).toHaveBeenLastCalledWith(null);
    expect(texts()).toEqual(["Look around"]);
  });
});
