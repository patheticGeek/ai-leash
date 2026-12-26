import type { Prompt } from "@ai-leash/core/types";
import { beforeEach, expect, it, vi } from "vitest";
import { tell, tellAnew } from "../lib/fakeHost";

vi.stubGlobal("localStorage", {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
});
vi.mock("../lib/host", () => import("../lib/fakeHost"));

const { permissionsForThread, useAppStore } = await import("./index");
const { followPrompts } = await import("./prompts");

const permission = (id: string, threadId = "main"): Prompt => ({
  kind: "permission",
  request: {
    id,
    threadId,
    ownerThreadId: threadId === "main" ? null : "main",
    kind: "shell",
    title: "Run a command?",
    detail: "ls",
  },
});
const question: Prompt = {
  kind: "question",
  request: { id: "q", threadId: "main", message: "Go on?", schema: {} },
};
const store = () => useAppStore.getState();
const asked = () =>
  permissionsForThread(store().pendingPermissions, "main").map((p) => p.id);

beforeEach(() => {
  useAppStore.setState({ pendingPermissions: {}, pendingElicitations: {} });
  followPrompts();
});

it("has every request of a thread, its own first and the oldest of them", () => {
  tell("prompts", { type: "asked", prompt: permission("a", "sub") });
  tell("prompts", { type: "asked", prompt: permission("b") });
  tell("prompts", { type: "asked", prompt: permission("c") });
  expect(asked()).toEqual(["b", "c", "a"]);
  tell("prompts", { type: "resolved", promptId: "b" });
  expect(asked()).toEqual(["c", "a"]);
});

it("takes over what the host has when it's told anew", () => {
  tellAnew("prompts", { prompts: [permission("a"), question] });
  const before = store().pendingPermissions.a;
  tellAnew("prompts", {
    prompts: [permission("a"), permission("b"), { kind: "unknown" }],
  });
  expect(asked()).toEqual(["a", "b"]);
  expect(store().pendingPermissions.a).toBe(before);
  expect(store().pendingElicitations).toEqual({});
});
