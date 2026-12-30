import { describe, expect, it } from "vitest";
import { isDiffSourceKind } from "./diffModel.ts";

describe("isDiffSourceKind", () => {
  it("accepts only known sources", () => {
    expect(isDiffSourceKind("branch")).toBe(true);
    expect(isDiffSourceKind("lastTurn")).toBe(false);
    expect(isDiffSourceKind(null)).toBe(false);
  });
});
