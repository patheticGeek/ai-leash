import { describe, expect, it } from "vitest";
import { formatRelativeAge, formatTokenCount } from "./format.ts";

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

const MIN = 60;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe("formatRelativeAge", () => {
  it("says now for under a minute, and for a time in the future", () => {
    expect(formatRelativeAge(0)).toBe("now");
    expect(formatRelativeAge(59)).toBe("now");
    expect(formatRelativeAge(-30)).toBe("now");
  });

  it("rounds down to whole minutes, hours, days and weeks", () => {
    expect(formatRelativeAge(MIN)).toBe("1m");
    expect(formatRelativeAge(5 * MIN + 59)).toBe("5m");
    expect(formatRelativeAge(59 * MIN + 59)).toBe("59m");
    expect(formatRelativeAge(HOUR)).toBe("1h");
    expect(formatRelativeAge(2 * HOUR + 59 * MIN)).toBe("2h");
    expect(formatRelativeAge(23 * HOUR + 59 * MIN)).toBe("23h");
    expect(formatRelativeAge(DAY)).toBe("1d");
    expect(formatRelativeAge(6 * DAY + 23 * HOUR)).toBe("6d");
    expect(formatRelativeAge(7 * DAY)).toBe("1w");
    expect(formatRelativeAge(20 * DAY)).toBe("2w");
    expect(formatRelativeAge(364 * DAY)).toBe("52w");
  });

  it("switches to years after a year", () => {
    expect(formatRelativeAge(365 * DAY)).toBe("1y");
    expect(formatRelativeAge(800 * DAY)).toBe("2y");
  });
});
