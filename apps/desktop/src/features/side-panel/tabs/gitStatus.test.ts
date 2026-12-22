import { describe, expect, it } from "vitest";
import { isWithin } from "./gitStatus";

describe("isWithin", () => {
  it("matches the root and paths under it only", () => {
    expect(isWithin("/r", "/r")).toBe(true);
    expect(isWithin("/r/a/b", "/r")).toBe(true);
    expect(isWithin("/rest", "/r")).toBe(false);
  });
});
