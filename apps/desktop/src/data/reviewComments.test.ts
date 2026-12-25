import { beforeEach, expect, it, vi } from "vitest";
import { LS_KEYS } from "../lib/localStorageKeys";

const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
});

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));

const { importReviewComments } = await import("./reviewComments");

const comment = (id: string) => ({
  id,
  path: "/code/a.ts",
  startLine: 1,
  endLine: 1,
  snippet: "a",
  body: "Why?",
  createdAt: 1,
});
const kept = () => localStorage.getItem(LS_KEYS.reviewComments);
const added = () =>
  invoke.mock.calls
    .filter(([command]) => command === "add_review_comment")
    .map(([, { threadId, comment }]) => [threadId, comment.id]);

beforeEach(() => {
  invoke.mockReset();
  localStorage.setItem(
    LS_KEYS.reviewComments,
    JSON.stringify({ a: [comment("1"), comment("2")], gone: [comment("3")] }),
  );
});

it("moves the window's own comments to the backend once", async () => {
  invoke.mockImplementation(async (command, { threadId }) =>
    command === "get_thread" && threadId !== "gone" ? { id: threadId } : null,
  );
  await importReviewComments();
  expect(added()).toEqual([
    ["a", "1"],
    ["a", "2"],
  ]);
  expect(kept()).toBeNull();
  await importReviewComments();
  expect(added()).toHaveLength(2);
});

it("keeps what couldn't go", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  invoke.mockRejectedValue("the database is locked");
  await importReviewComments();
  expect(Object.keys(JSON.parse(kept() ?? "{}"))).toEqual(["a", "gone"]);
});
