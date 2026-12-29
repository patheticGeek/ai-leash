import { describe, expect, it } from "vitest";
import { fitForWidth, scrollForColumn, wideMinFor } from "./boardFit";

describe("fitForWidth", () => {
  const icons = wideMinFor({ hasNames: false, hasSettings: true });
  it("shows everything on a wide board", () => {
    expect(fitForWidth(1400, icons)).toBe("wide");
    expect(fitForWidth(640, icons)).toBe("wide");
  });
  it("needs more room for the tools' names", () => {
    const names = wideMinFor({ hasNames: true, hasSettings: false });
    expect(fitForWidth(899, names)).toBe("narrow");
    expect(fitForWidth(900, names)).toBe("wide");
    const withSettings = wideMinFor({ hasNames: true, hasSettings: true });
    expect(fitForWidth(900, withSettings)).toBe("narrow");
  });
  it("folds the tools away, then New task's label, as the board narrows", () => {
    expect(fitForWidth(639, icons)).toBe("narrow");
    expect(fitForWidth(440, icons)).toBe("narrow");
    expect(fitForWidth(439, icons)).toBe("tight");
    expect(fitForWidth(300, icons)).toBe("tight");
  });
});

describe("scrollForColumn", () => {
  // Five 300px columns, 16px apart and from the board's edges.
  const columns = [0, 1, 2, 3, 4].map((i) => ({
    start: 16 + i * 316,
    end: 316 + i * 316,
  }));
  const scroll = (index: number, width: number) =>
    scrollForColumn(columns, index, width, 16);

  it("stays at the start while the column fits there", () => {
    expect(scroll(1, 820)).toBe(0);
    expect(scroll(3, 1300)).toBe(0);
  });
  it("scrolls by whole columns, as few as it takes", () => {
    expect(scroll(2, 820)).toBe(316);
    expect(scroll(3, 820)).toBe(632);
  });
  it("puts a column that doesn't fit at the start", () => {
    expect(scroll(3, 200)).toBe(948);
  });
  it("does nothing for a column that isn't there", () => {
    expect(scroll(9, 820)).toBe(0);
  });
});
