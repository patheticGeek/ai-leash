import { beforeEach, describe, expect, it, vi } from "vitest";

// Tauri's event bus, faked: `emit` delivers to whatever is listening.
const handlers = new Map<string, Set<(e: { payload: unknown }) => void>>();
vi.mock("@tauri-apps/api/event", () => ({
  listen: (event: string, handler: (e: { payload: unknown }) => void) => {
    let set = handlers.get(event);
    if (!set) {
      set = new Set();
      handlers.set(event, set);
    }
    set.add(handler);
    return Promise.resolve(() => set.delete(handler));
  },
}));
const emit = (event: string, payload: unknown) => {
  for (const h of handlers.get(event) ?? []) h({ payload });
};

const loadThreadHistory = vi.fn(() => Promise.resolve([]));
vi.mock("../../lib/tauriApi", () => ({
  api: {
    loadThreadHistory,
    getRateLimitResume: vi.fn(() => Promise.resolve(null)),
    getContextUsage: vi.fn(() => Promise.resolve(null)),
  },
}));
vi.mock("../../data/threadHistory", () => ({
  getPrefetchedThreadHistory: vi.fn(() => undefined),
  forgetPrefetchedThreadHistory: vi.fn(),
  setLiveStreamCheck: vi.fn(),
}));
vi.mock("../../store", () => ({
  useAppStore: {
    getState: () => ({
      setThreadTitle: vi.fn(),
      setSubAgentEntries: vi.fn(),
    }),
  },
}));
// No animation frames in Node: run the per-frame batch on its timeout.
vi.stubGlobal("requestAnimationFrame", () => 0);
vi.stubGlobal("cancelAnimationFrame", () => {});

const { threadStreams } = await import("./threadStreams");
const {
  isSubAgentFollowed,
  getState: threadStreamState,
  peek: peekThreadStream,
  retain: retainThreadStream,
  setEntries: setThreadStreamEntries,
  startNew: startNewThreadStream,
  whenListening: whenThreadStreamListening,
} = threadStreams;

const tick = () => new Promise((r) => setTimeout(r, 150));

beforeEach(() => {
  vi.clearAllMocks();
  handlers.clear();
});

describe("threadStreams", () => {
  it("keeps taking a reply with no component subscribed", async () => {
    const release = retainThreadStream("a", { start: true });
    await whenThreadStreamListening("a");
    emit("thread://a/chunk", "Hello");
    emit("thread://a/chunk", ", world");
    await tick();
    const entries = threadStreamState("a").entries;
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      kind: "text",
      role: "assistant",
      content: "Hello, world",
    });
    release();
    await tick();
  });

  it("stays open while a keeper holds it, and goes with the last hold", async () => {
    const keeper = retainThreadStream("b", { start: false });
    const panel = retainThreadStream("b", { start: true });
    await whenThreadStreamListening("b");
    // The thread is hidden: its own hold goes, the keeper's stays.
    panel();
    await tick();
    emit("thread://b/error", "boom");
    expect(threadStreamState("b").error).toBe("boom");
    // The tab closes.
    keeper();
    await tick();
    expect(peekThreadStream("b")).toBeNull();
    expect(handlers.get("thread://b/chunk")?.size ?? 0).toBe(0);
  });

  it("a new thread starts from what's on screen, without loading history", async () => {
    startNewThreadStream("c");
    const release = retainThreadStream("c", { start: true });
    await whenThreadStreamListening("c");
    expect(threadStreamState("c").historyLoaded).toBe(true);
    expect(loadThreadHistory).not.toHaveBeenCalled();
    release();
    await tick();
  });
});

describe("a sub-agent", () => {
  it("is followed from its start until its thread's stream closes", async () => {
    const start = () =>
      emit("thread://o/sub_agent_start", {
        callId: "1",
        subThreadId: "sub",
        description: "Look",
        prompt: "Look around",
        model: "m",
        effort: null,
      });
    expect(isSubAgentFollowed("sub")).toBe(false);
    const release = retainThreadStream("o", { start: true });
    await whenThreadStreamListening("o");
    start();
    expect(isSubAgentFollowed("sub")).toBe(true);
    expect(handlers.get("thread://sub/user_message")?.size).toBe(1);
    release();
    await tick();
    expect(isSubAgentFollowed("sub")).toBe(false);
    // Opened again, its thread hears nothing more of it.
    const again = retainThreadStream("o", { start: true });
    await whenThreadStreamListening("o");
    expect(isSubAgentFollowed("sub")).toBe(false);
    again();
    await tick();
  });
});

describe("a thread's plans", () => {
  it("follow its plan events, and a cleared transcript takes them", async () => {
    const release = retainThreadStream("p", { start: true });
    await whenThreadStreamListening("p");
    emit("thread://p/plan", {
      planId: "todos",
      plan: {
        kind: "items",
        entries: [{ content: "Fix it", status: "in_progress" }],
      },
    });
    emit("thread://p/plan", {
      planId: "plan",
      plan: { kind: "text", text: "# Plan", approval: "pending" },
    });
    expect(threadStreamState("p").plans.todo?.entries).toHaveLength(1);
    expect(threadStreamState("p").plans.proposal?.approval).toBe("pending");
    emit("thread://p/plan", { planId: "todos", plan: null });
    expect(threadStreamState("p").plans.todo).toBeNull();
    await tick();
    setThreadStreamEntries("p", []);
    expect(threadStreamState("p").plans.proposal).toBeNull();
    release();
    await tick();
  });

  it("are rebuilt from the saved transcript", async () => {
    loadThreadHistory.mockResolvedValueOnce([
      {
        id: 1,
        role: "plan",
        content: JSON.stringify({
          planId: "todos",
          plan: {
            kind: "items",
            entries: [{ content: "Fix it", status: "pending" }],
          },
        }),
        toolCalls: null,
        createdAt: 1,
        durationSeconds: null,
        attachments: [],
      },
    ] as never);
    const release = retainThreadStream("q", { start: true });
    await whenThreadStreamListening("q");
    await tick();
    expect(threadStreamState("q").plans.todo?.entries[0]?.content).toBe(
      "Fix it",
    );
    release();
    await tick();
  });
});
