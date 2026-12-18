import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
});

let backendRows: ConversationSummary[] = [];
const setProjectRoot = vi.fn((_path: string) => Promise.resolve("project-id"));
const setConversationRoot = vi.fn(
  (_id: string, _root: string | null, _cwd: string) => Promise.resolve(),
);
const setViewRoot = vi.fn((_cwd: string) => Promise.resolve());
vi.mock("../lib/tauriApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/tauriApi")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      setProjectRoot,
      setConversationRoot,
      setViewRoot,
      getChatsRoot: () => Promise.resolve("/home/me"),
      listConversations: () => Promise.resolve(backendRows),
      setConversationBackend: vi.fn(() => Promise.resolve()),
      setPermissionMode: vi.fn(() => Promise.resolve()),
    },
  };
});
vi.mock("../data/conversationHistory", () => ({
  PRESS_REUSE_MS: 1000,
  needsHistoryPrefetch: () => true,
  forgetPrefetchedConversationHistory: vi.fn(),
  prefetchConversationHistory: vi.fn(() => Promise.resolve()),
}));

import type { ConversationSummary } from "../lib/tauriApi";

const { useAppStore } = await import("./index");
const { getConversations, setConversations } = await import(
  "../data/conversations"
);
const { conversationCheckoutPath } = await import("./conversationSlice");
const { loadChatsRoot } = await import("../lib/chatsRoot");
const { queryClient } = await import("../lib/queryClient");
const { qk } = await import("../data/keys");
// `startNewConversation` reads Settings > Chat's defaults: none set.
queryClient.setQueryData(qk.preferences, {});

const row = (id: string, projectRoot: string | null) =>
  ({
    id,
    projectRoot,
    projectId: projectRoot ? "project-id" : null,
    worktreePath: null,
    updatedAt: 1,
    lastReplyAt: null,
    role: null,
    done: false,
  }) as unknown as ConversationSummary;

describe("chats with no project", () => {
  beforeEach(async () => {
    storage.clear();
    setProjectRoot.mockClear();
    setConversationRoot.mockClear();
    setViewRoot.mockClear();
    await loadChatsRoot();
    backendRows = [row("loose", null)];
    setConversations(() => backendRows);
    useAppStore.setState({
      activeSessionId: null,
      draft: null,
      projectRoot: "/proj/old",
      projectId: "old-id",
      recentProjects: [{ path: "/proj/old", name: "old" }],
    });
  });

  it("runs in the chats folder", () => {
    expect(conversationCheckoutPath(row("loose", null))).toBe("/home/me");
    expect(conversationCheckoutPath(row("in", "/proj/demo"))).toBe(
      "/proj/demo",
    );
  });

  it("starts as a new thread with no project, opening none", async () => {
    await useAppStore.getState().startNewChat();
    const s = useAppStore.getState();
    expect(s.draft?.projectRoot).toBeNull();
    expect(s.projectRoot).toBeNull();
    expect(s.projectId).toBeNull();
    expect(setProjectRoot).not.toHaveBeenCalled();
    expect(setViewRoot).toHaveBeenCalledWith("/home/me");
  });

  it("opens without opening a project", async () => {
    await useAppStore.getState().openConversation("loose");
    expect(useAppStore.getState()).toMatchObject({
      activeSessionId: "loose",
      projectRoot: null,
      projectId: null,
    });
    expect(setProjectRoot).not.toHaveBeenCalled();
    expect(setConversationRoot).toHaveBeenCalledWith("loose", null, "/home/me");
  });

  it("moves under its project when an agent attaches it", async () => {
    await useAppStore.getState().openConversation("loose");
    backendRows = [row("loose", "/proj/new")];
    await useAppStore.getState().handleConversationAttached({
      conversationId: "loose",
      projectRoot: "/proj/new",
      projectId: "project-id",
    });
    const s = useAppStore.getState();
    expect(getConversations()[0].projectRoot).toBe("/proj/new");
    expect(s.recentProjects.map((p) => p.path)).toEqual([
      "/proj/old",
      "/proj/new",
    ]);
    expect(s.projectRoot).toBe("/proj/new");
    expect(s.projectId).toBe("project-id");
    expect(s.checkoutPathBySession.loose).toBe("/proj/new");
    expect(setConversationRoot).toHaveBeenLastCalledWith(
      "loose",
      "/proj/new",
      "/proj/new",
    );
  });

  it("leaves the open project alone when another chat is attached", async () => {
    useAppStore.setState({ activeSessionId: "elsewhere" });
    backendRows = [row("loose", "/proj/old")];
    await useAppStore.getState().handleConversationAttached({
      conversationId: "loose",
      projectRoot: "/proj/old",
      projectId: "old-id",
    });
    const s = useAppStore.getState();
    expect(s.projectRoot).toBe("/proj/old");
    expect(s.recentProjects).toHaveLength(1);
    expect(setProjectRoot).not.toHaveBeenCalled();
  });
});
