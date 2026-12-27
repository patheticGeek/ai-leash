import { describe, expect, it } from "vitest";
import { pathIn, wholePath } from "./checkoutPaths";

describe("a path in a checkout", () => {
  it.each([
    ["/r", "/r/src/a b.ts", "src/a b.ts"],
    ["/r", "/r", ""],
    ["/", "/etc/hosts", "etc/hosts"],
    ["/r", "/r/odd\\name", "odd\\name"],
    ["C:\\r", "C:\\r\\src\\a.ts", "src/a.ts"],
  ])("in %s, %s is %s, and back", (root, whole, path) => {
    expect(pathIn(root, whole)).toBe(path);
    expect(wholePath(root, path)).toBe(whole);
  });

  it("stays whole outside the checkout", () => {
    expect(pathIn("/r", "/rest/a.ts")).toBe("/rest/a.ts");
    expect(wholePath("/r", "/rest/a.ts")).toBe("/rest/a.ts");
  });

  it("takes a link's way of writing one on Windows", () => {
    expect(pathIn("C:\\r", "C:/r/src/a.ts")).toBe("src/a.ts");
  });
});
