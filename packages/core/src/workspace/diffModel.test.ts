import { describe, expect, it } from "vitest";
import { isDiffSourceKind, splitPath } from "./diffModel.ts";

describe("splitPath", () => {
  it("splits a checkout path into name and folder", () => {
    expect(splitPath("/r", "/r/src/lib/a b.ts")).toEqual({
      name: "a b.ts",
      dir: "src/lib",
      rel: "src/lib/a b.ts",
    });
    expect(splitPath("/r", "/r/top.md")).toEqual({
      name: "top.md",
      dir: "",
      rel: "top.md",
    });
  });
});

describe("isDiffSourceKind", () => {
  it("accepts only known sources", () => {
    expect(isDiffSourceKind("branch")).toBe(true);
    expect(isDiffSourceKind("lastTurn")).toBe(false);
    expect(isDiffSourceKind(null)).toBe(false);
  });
});
