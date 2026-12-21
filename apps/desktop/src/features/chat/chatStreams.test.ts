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

const loadConversationHistory = vi.fn(() => Promise.resolve([]));
vi.mock("../../lib/tauriApi", () => ({
  api: {
    loadConversationHistory,
    getRateLimitResume: vi.fn(() => Promise.resolve(null)),
    getContextUsage: vi.fn(() => Promise.resolve(null)),
    getUsageTotals: vi.fn(() => Promise.resolve(null)),
  },
}));
vi.mock("../../data/conversationHistory", () => ({
  getPrefetchedConversationHistory: vi.fn(() => undefined),
  forgetPrefetchedConversationHistory: vi.fn(),
  setLiveStreamCheck: vi.fn(),
}));
vi.mock("../../store", () => ({
  useAppStore: {
    getState: () => ({
      setConversationTitle: vi.fn(),
      setSubAgentEntries: vi.fn(),
    }),
  },
}));
// No animation frames in Node: run the per-frame batch on its timeout.
vi.stubGlobal("requestAnimationFrame", () => 0);
vi.stubGlobal("cancelAnimationFrame", () => {});

const {
  chatStreamState,
  peekChatStream,
  retainChatStream,
  setChatStreamEntries,
  startNewThreadStream,
  whenChatStreamListening,
} = await import("./chatStreams");

const tick = () => new Promise((r) => setTimeout(r, 150));

beforeEach(() => {
  vi.clearAllMocks();
  handlers.clear();
});

describe("chatStreams", () => {
  it("keeps taking a reply with no component subscribed", async () => {
    const release = retainChatStream("a", { start: true });
    await whenChatStreamListening("a");
    emit("chat://a/chunk", "Hello");
    emit("chat://a/chunk", ", world");
    await tick();
    const entries = chatStreamState("a").entries;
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
    const keeper = retainChatStream("b", { start: false });
    const panel = retainChatStream("b", { start: true });
    await whenChatStreamListening("b");
    // The chat is hidden: its own hold goes, the keeper's stays.
    panel();
    await tick();
    emit("chat://b/error", "boom");
    expect(chatStreamState("b").error).toBe("boom");
    // The tab closes.
    keeper();
    await tick();
    expect(peekChatStream("b")).toBeNull();
    expect(handlers.get("chat://b/chunk")?.size ?? 0).toBe(0);
  });

  it("a new thread starts from what's on screen, without loading history", async () => {
    startNewThreadStream("c");
    const release = retainChatStream("c", { start: true });
    await whenChatStreamListening("c");
    expect(chatStreamState("c").historyLoaded).toBe(true);
    expect(loadConversationHistory).not.toHaveBeenCalled();
    release();
    await tick();
  });
});

describe("a chat's plans", () => {
  it("follow its plan events, and a cleared transcript takes them", async () => {
    const release = retainChatStream("p", { start: true });
    await whenChatStreamListening("p");
    emit("chat://p/plan", {
      planId: "todos",
      plan: {
        kind: "items",
        entries: [{ content: "Fix it", status: "in_progress" }],
      },
    });
    emit("chat://p/plan", {
      planId: "plan",
      plan: { kind: "text", text: "# Plan", approval: "pending" },
    });
    expect(chatStreamState("p").plans.todo?.entries).toHaveLength(1);
    expect(chatStreamState("p").plans.proposal?.approval).toBe("pending");
    emit("chat://p/plan", { planId: "todos", plan: null });
    expect(chatStreamState("p").plans.todo).toBeNull();
    await tick();
    setChatStreamEntries("p", []);
    expect(chatStreamState("p").plans.proposal).toBeNull();
    release();
    await tick();
  });

  it("are rebuilt from the saved transcript", async () => {
    loadConversationHistory.mockResolvedValueOnce([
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
    const release = retainChatStream("q", { start: true });
    await whenChatStreamListening("q");
    await tick();
    expect(chatStreamState("q").plans.todo?.entries[0]?.content).toBe("Fix it");
    release();
    await tick();
  });
});
