import { describe, expect, it } from "vitest";
import { languageForWord, lezerTokens } from "./codeHighlight";
import { languageForFile } from "./codeLanguages";

async function tokensOf(word: string, code: string) {
  const description = languageForWord(word);
  if (!description) throw new Error(`no language for ${word}`);
  const support = await description.load();
  return lezerTokens(support.language, code).map((t) => [
    code.slice(t.start, t.end),
    t.type,
  ]);
}

describe("languageForWord", () => {
  it("finds a fence's language by name, alias or extension", () => {
    expect(languageForWord("ts")?.name).toBe("TypeScript");
    expect(languageForWord("TypeScript")?.name).toBe("TypeScript");
    expect(languageForWord("yml")?.name).toBe("YAML");
    expect(languageForWord("bash")?.name).toBe("Shell");
    expect(languageForWord("rs")?.name).toBe("Rust");
    expect(languageForWord("tf")?.name).toBe("HCL");
  });

  it("is null for plain text and unknown words", () => {
    expect(languageForWord("plaintext")).toBeNull();
    expect(languageForWord("text")).toBeNull();
    expect(languageForWord("nonsense")).toBeNull();
  });

  it("agrees with the editor's file mapping", () => {
    expect(languageForWord("tsx")).toBe(languageForFile("/r/a.tsx"));
    expect(languageForWord("py")).toBe(languageForFile("/r/a.py"));
  });
});

describe("lezerTokens", () => {
  it("names each range by the editor's role", async () => {
    const tokens = await tokensOf("ts", 'const n = 1; // hi\nlet s = "x";');
    expect(tokens).toContainEqual(["const", "keyword"]);
    expect(tokens).toContainEqual(["1", "number"]);
    expect(tokens).toContainEqual(["// hi", "comment"]);
    expect(tokens).toContainEqual(['"x"', "string"]);
  });

  it("works for the legacy stream modes too", async () => {
    const tokens = await tokensOf("bash", "# note\necho 'hi'");
    expect(tokens).toContainEqual(["# note", "comment"]);
    expect(tokens).toContainEqual(["'hi'", "string"]);
  });

  it("returns ranges in order, without overlaps", async () => {
    const json = languageForWord("json");
    if (!json) throw new Error("no JSON");
    const tokens = lezerTokens(
      (await json.load()).language,
      '{"a": [1, true, null], "b": {"c": "d"}}',
    );
    expect(tokens.length).toBeGreaterThan(5);
    for (let i = 1; i < tokens.length; i++) {
      expect(tokens[i].start).toBeGreaterThanOrEqual(tokens[i - 1].end);
    }
  });
});
