import { describe, expect, it } from "vitest";
import { formatTokenCount } from "./format";

describe("formatTokenCount", () => {
  it.each([
    [0, "0"],
    [999, "999"],
    [1000, "1k"],
    [1500, "1.5k"],
    [12_345, "12.3k"],
    [99_960, "100k"],
    [200_000, "200k"],
    [999_999, "1M"],
    [1_000_000, "1M"],
    [1_500_000, "1.5M"],
    [2_000_000, "2M"],
  ])("formats %d as %s", (n, expected) => {
    expect(formatTokenCount(n)).toBe(expected);
  });
});
