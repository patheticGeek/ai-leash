import { beforeEach, describe, expect, it, vi } from "vitest";

// The store's slices read and write tab state through localStorage.
const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
});

const getSubAgent = vi.fn();
vi.mock("../../lib/tauriApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/tauriApi")>();
  return { ...actual, api: { ...actual.api, getSubAgent } };
});

const { useAppStore } = await import("../../store");
const { queryClient } = await import("../../lib/queryClient");
const { qk } = await import("../../data/keys");
const { openChat } = await import("./openChat");

const SUB = "5ab5ab5a-6666-4000-8000-000000000000";

function row(id: string) {
  return {
    id,
    projectRoot: "/proj",
    title: id,
    updatedAt: 0,
    role: null,
    taskNumber: null,
  };
}

function subAgent(parentSessionId: string) {
  return {
    id: SUB,
    parentSessionId,
    description: "Check the tests",
    status: "done",
    startedAt: 1,
    finishedAt: 2,
    model: "m",
    effort: null,
    rateLimitResetAt: null,
  };
}

describe("openChat", () => {
  const openConversation = vi.fn(async (id: string) => {
    useAppStore.setState({ activeSessionId: id, chatTabs: [] });
  });

  beforeEach(() => {
    queryClient.clear();
    queryClient.setQueryData(qk.conversations, [row("parent"), row("other")]);
    getSubAgent.mockReset();
    openConversation.mockClear();
    useAppStore.setState({
      activeSessionId: "other",
      chatTabs: [],
      panelTabs: [],
      openConversation,
    });
  });

  it("switches to a listed chat", async () => {
    await openChat("parent");
    expect(openConversation).toHaveBeenCalledWith("parent");
    expect(getSubAgent).not.toHaveBeenCalled();
  });

  it("opens a sub-agent's tab in its parent, switching there first", async () => {
    getSubAgent.mockResolvedValue(subAgent("parent"));
    await openChat(SUB);
    expect(openConversation).toHaveBeenCalledWith("parent");
    const s = useAppStore.getState();
    expect(s.activeSessionId).toBe("parent");
    expect(s.chatTabs).toEqual([
      {
        id: `subagent:${SUB}`,
        kind: "subagent",
        subSessionId: SUB,
        label: "Check the tests",
      },
    ]);
    expect(s.activeChatTabId).toBe(`subagent:${SUB}`);
  });

  it("opens it in place when its parent is on screen, or brings its tab forward", async () => {
    getSubAgent.mockResolvedValue(subAgent("other"));
    await openChat(SUB);
    expect(openConversation).not.toHaveBeenCalled();
    expect(useAppStore.getState().activeChatTabId).toBe(`subagent:${SUB}`);

    useAppStore.setState({ activeChatTabId: "primary" });
    getSubAgent.mockClear();
    await openChat(SUB);
    expect(getSubAgent).not.toHaveBeenCalled();
    expect(useAppStore.getState().chatTabs).toHaveLength(1);
    expect(useAppStore.getState().activeChatTabId).toBe(`subagent:${SUB}`);
  });

  it("does nothing for a chat that's gone", async () => {
    getSubAgent.mockResolvedValue(null);
    await openChat("gone");
    expect(openConversation).not.toHaveBeenCalled();
    expect(useAppStore.getState().chatTabs).toEqual([]);
  });
});
