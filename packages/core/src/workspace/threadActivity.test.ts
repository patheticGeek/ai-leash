import { expect, it } from "vitest";
import { hasThreadStatus, threadWork } from "./threadActivity.ts";

it("goes by the turn, then by what runs under it", () => {
  const runningUnder = "1 sub-agent running";
  expect(threadWork({ startedAtMs: 1, runningUnder })).toBe("turn");
  expect(threadWork({ startedAtMs: null, runningUnder })).toBe("under");
  expect(threadWork({ startedAtMs: null, runningUnder: "" })).toBeNull();
  expect(threadWork(undefined)).toBeNull();
});

it("has a status while it works, or once it replied", () => {
  expect(hasThreadStatus({ runningUnder: "1 sub-agent running" })).toBe(true);
  expect(hasThreadStatus(undefined, 5)).toBe(true);
  expect(hasThreadStatus({ attention: "question" })).toBe(false);
});
