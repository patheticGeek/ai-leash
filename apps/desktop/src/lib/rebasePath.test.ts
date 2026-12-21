import { describe, expect, it } from "vitest";
import { isSameOrUnder, rebasePath } from "./rebasePath";

describe("rebasePath", () => {
  it("rebases the path itself and what's under it", () => {
    expect(rebasePath("/p/a", "/p/a", "/p/b")).toBe("/p/b");
    expect(rebasePath("/p/a/x/y.ts", "/p/a", "/p/b/a")).toBe("/p/b/a/x/y.ts");
    expect(rebasePath("C:\\p\\a\\x.ts", "C:\\p\\a", "C:\\p\\b")).toBe(
      "C:\\p\\b\\x.ts",
    );
  });
  it("leaves siblings that share a prefix alone", () => {
    expect(rebasePath("/p/ab/x", "/p/a", "/p/b")).toBeNull();
    expect(isSameOrUnder("/p/ab", "/p/a")).toBe(false);
    expect(isSameOrUnder("/p/a/b", "/p/a")).toBe(true);
  });
});
