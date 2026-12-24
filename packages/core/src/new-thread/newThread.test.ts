import { describe, expect, it } from "vitest";
import { addPrefill, pickHint, randomBranchName } from "./index.ts";

describe("the new-thread screen", () => {
  it("picks within range at both ends of the random scale", () => {
    const hints = ["a", "b", "c"];
    expect(pickHint(hints, () => 0)).toBe("a");
    expect(pickHint(hints, () => 0.9999)).toBe("c");
    expect(pickHint(hints, () => 1)).toBe("c");
  });

  it("weighs n hints n, n - 1, … 1", () => {
    const hints = ["a", "b", "c", "d"];
    // One draw in the middle of each of the 4 + 3 + 2 + 1 equal parts.
    const picks = Array.from({ length: 10 }, (_, i) =>
      pickHint(hints, () => (i + 0.5) / 10),
    );
    expect(hints.map((h) => picks.filter((p) => p === h).length)).toEqual([
      4, 3, 2, 1,
    ]);
  });

  it("adds a prefill after what's typed, once", () => {
    expect(addPrefill("", "@thread:")).toBe("@thread:");
    expect(addPrefill("Continue from", "@thread:")).toBe(
      "Continue from @thread:",
    );
    expect(addPrefill("Continue from\n", "@thread:")).toBe(
      "Continue from\n@thread:",
    );
    expect(addPrefill("Continue from @thread:", "@thread:")).toBe(
      "Continue from @thread:",
    );
  });

  it("names a branch as none is", () => {
    const name = randomBranchName([]);
    expect(name).toMatch(/^[a-z-]+$/);
    // However many there are.
    const taken = { [Symbol.iterator]: () => [name][Symbol.iterator]() };
    expect(randomBranchName(taken)).not.toBe(name);
  });
});
