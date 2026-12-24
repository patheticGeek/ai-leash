import type {
  ElicitationRequestPayload,
  PermissionRequestPayload,
} from "@ai-leash/core/types";
import { expect, it, vi } from "vitest";

// The store's slices read tab state from localStorage as they load.
vi.stubGlobal("localStorage", {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
});

const { anyThreadAttention, threadAttention } = await import(
  "./threadAttention"
);

const approval = (
  threadId: string,
  ownerThreadId: string | null = null,
): PermissionRequestPayload => ({
  id: `${threadId}-approval`,
  threadId,
  ownerThreadId,
  kind: "shell",
  title: "Run a command?",
  detail: "ls",
});

const question = (threadId: string): ElicitationRequestPayload => ({
  id: `${threadId}-question`,
  threadId,
  message: "Go on?",
  schema: { type: "object", properties: {} },
});

const waiting = (
  approvals: PermissionRequestPayload[],
  questions: ElicitationRequestPayload[] = [],
) => ({
  pendingPermissions: Object.fromEntries(approvals.map((p) => [p.threadId, p])),
  pendingElicitations: Object.fromEntries(questions.map((q) => [q.id, q])),
});

it("marks the side thread that asks, not the thread it sits beside", () => {
  const s = waiting([approval("side")]);
  expect(threadAttention(s, "side")).toBe("approval");
  expect(threadAttention(s, "main")).toBeNull();
  expect(threadAttention(waiting([], [question("side")]), "side")).toBe(
    "question",
  );
});

it("marks the thread a sub-agent works for", () => {
  expect(threadAttention(waiting([approval("sub", "side")]), "side")).toBe(
    "approval",
  );
});

it("puts an approval before a question", () => {
  const s = waiting([approval("main")], [question("main")]);
  expect(threadAttention(s, "main")).toBe("approval");
});

it("is nothing without a thread", () => {
  expect(threadAttention(waiting([approval("main")]), null)).toBeNull();
});

it("finds the one waiting among several, an approval first", () => {
  const s = waiting([approval("b")], [question("a")]);
  expect(anyThreadAttention(s, [null, "a", "b"])).toBe("approval");
  expect(anyThreadAttention(s, [null, "a"])).toBe("question");
  expect(anyThreadAttention(s, [null, "c"])).toBeNull();
});
