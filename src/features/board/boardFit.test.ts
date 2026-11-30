import { describe, expect, it } from "vitest";
import { fitForWidth } from "./boardFit";

describe("fitForWidth", () => {
  it("shows everything on a wide board", () => {
    expect(fitForWidth(1400)).toBe("wide");
    expect(fitForWidth(560)).toBe("wide");
  });
  it("folds the tools away, then New task's label, as the board narrows", () => {
    expect(fitForWidth(559)).toBe("narrow");
    expect(fitForWidth(440)).toBe("narrow");
    expect(fitForWidth(439)).toBe("tight");
    expect(fitForWidth(300)).toBe("tight");
  });
});
