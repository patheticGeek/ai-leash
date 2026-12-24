import { THREAD_EVENT_TYPES } from "@ai-leash/core/transcript";
import { beforeEach, expect, it, vi } from "vitest";

const handlers = new Map<string, (e: { payload: unknown }) => void>();
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (event: string, handler: (e: { payload: unknown }) => void) => {
    handlers.set(event, handler);
    return () => handlers.delete(event);
  },
}));
const invoke = vi.fn(async (_command: string, _args?: unknown) => null);
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const { host } = await import("./hostApi");

beforeEach(() => {
  handlers.clear();
  invoke.mockClear();
});

it("reads threads with the backend's commands", async () => {
  const { threads } = host;
  await threads.list();
  await threads.listProjects();
  await threads.get("a");
  await threads.loadHistory("a");
  await threads.getContextUsage("a");
  await threads.getRateLimitResume("a");
  expect(invoke.mock.calls.map(([command]) => command)).toEqual([
    "list_threads",
    "list_projects",
    "get_thread",
    "load_thread_history",
    "get_context_usage",
    "get_rate_limit_resume",
  ]);
  expect(invoke.mock.calls.slice(2).map(([, args]) => args)).toEqual(
    Array(4).fill({ threadId: "a" }),
  );
});

it("hears each of a thread's events until closed", async () => {
  const onEvent = vi.fn();
  const subscription = host.threads.subscribe("a", { onEvent });
  await subscription.ready;
  expect([...handlers.keys()]).toEqual(
    THREAD_EVENT_TYPES.map((type) => `thread://a/${type}`),
  );
  handlers.get("thread://a/chunk")?.({ payload: "Hello" });
  expect(onEvent).toHaveBeenCalledWith({ type: "chunk", payload: "Hello" });
  subscription.close();
  await Promise.resolve();
  expect(handlers.size).toBe(0);
});

it("listens only to the types asked for", async () => {
  const types = ["chunk", "tool_call"] as const;
  await host.threads.subscribe("a", { types, onEvent: vi.fn() }).ready;
  expect([...handlers.keys()]).toEqual([
    "thread://a/chunk",
    "thread://a/tool_call",
  ]);
});
