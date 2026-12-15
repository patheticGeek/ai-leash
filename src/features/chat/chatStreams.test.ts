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
