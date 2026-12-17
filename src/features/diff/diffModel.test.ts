import { describe, expect, it } from "vitest";
import { diffLanguage, isDiffSourceKind, splitPath } from "./diffModel";

describe("diffLanguage", () => {
  it("uses the editor's language, in CodeBlock's names", () => {
    expect(diffLanguage("/r/src/a.rs")).toBe("rust");
    expect(diffLanguage("/r/App.TSX")).toBe("tsx");
    expect(diffLanguage("/r/x.mjs")).toBe("js");
    expect(diffLanguage("/r/q.gql")).toBe("gql");
    expect(diffLanguage("/r/Dockerfile")).toBe("dockerfile");
    expect(diffLanguage("/r/Makefile")).toBe("plaintext");
    expect(diffLanguage("/r/.gitignore")).toBe("plaintext");
  });
});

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
