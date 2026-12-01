import { describe, expect, it } from "vitest";
import { NEW_THREAD_HINTS, pickHint } from "./newThreadHints";

describe("newThreadHints", () => {
  it("keeps to the five most important hints", () => {
    expect(NEW_THREAD_HINTS).toHaveLength(5);
  });

  it("picks within range at both ends of the random scale", () => {
    expect(pickHint(() => 0)).toBe(NEW_THREAD_HINTS[0]);
    expect(pickHint(() => 0.9999)).toBe(NEW_THREAD_HINTS[4]);
    expect(pickHint(() => 1)).toBe(NEW_THREAD_HINTS[4]);
  });

  it("prefills only the actions hint", () => {
    const withPrefill = NEW_THREAD_HINTS.filter((h) => h.prefill);
    expect(withPrefill.map((h) => h.id)).toEqual(["actions"]);
    expect(withPrefill[0].prefill).toMatch(/ai-leash actions/);
  });
});
