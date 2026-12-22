import { describe, expect, it } from "vitest";
import { fuzzyFilter, fuzzyScore, normalize } from "./fuzzyMatch.ts";

describe("normalize", () => {
  it("lowercases and folds separators into one space", () => {
    expect(normalize("  AI-Leash__src/app.tsx ")).toBe("ai leash src app tsx");
  });
});

describe("fuzzyScore", () => {
  const thread = ["Fix the nav panel search", "ai-leash", "Threads"];

  it("matches a thread in project ai-leash for `ai leash`", () => {
    expect(fuzzyScore("ai leash", thread)).not.toBeNull();
    expect(fuzzyScore("AI_LEASH", thread)).not.toBeNull();
    expect(fuzzyScore("aileash", thread)).not.toBeNull();
  });

  it("matches `alsh` against ai-leash as a subsequence", () => {
    expect(fuzzyScore("alsh", ["ai-leash"])).not.toBeNull();
  });

  it("excludes the row when any word matches nothing", () => {
    expect(fuzzyScore("nav panel zzz", thread)).toBeNull();
    expect(fuzzyScore("qx", thread)).toBeNull();
  });

  it("every word may match a different field", () => {
    expect(fuzzyScore("search leash threads", thread)).not.toBeNull();
    // A word from the project plus a word from the title.
    expect(fuzzyScore("leash nav panel", thread)).not.toBeNull();
  });

  it("finds a task by its number, with or without #", () => {
    const task = ["#12 · Ship it", "ai-leash", "#12", "Threads"];
    expect(fuzzyScore("12", task)).not.toBeNull();
    expect(fuzzyScore("#12", task)).not.toBeNull();
  });

  it("scores exact, prefix, word start, substring, subsequence in order", () => {
    const score = (field: string) => fuzzyScore("leash", [field]) ?? -1;
    const exact = score("leash");
    const prefix = score("leash notes");
    const wordStart = score("the leash");
    const substring = score("unleashed");
    const subsequence = score("lxexaxsxh");
    expect(exact).toBeGreaterThan(prefix);
    expect(prefix).toBeGreaterThan(wordStart);
    expect(wordStart).toBeGreaterThan(substring);
    expect(substring).toBeGreaterThan(subsequence);
    expect(subsequence).toBeGreaterThan(0);
  });

  it("matches everything on an empty query", () => {
    expect(fuzzyScore("  ", thread)).toBe(0);
  });
});

describe("fuzzyFilter", () => {
  it("ranks exact/prefix, then word start, then subsequence", () => {
    const rows = [
      "a lush sheet", // no word holds l-e-a-s-h in order
      "Leash notes",
      "leash",
      "the leash",
      "unrelated",
    ];
    expect(fuzzyFilter("leash", rows, (r) => [r])).toEqual([
      "leash", // exact
      "Leash notes", // prefix
      "the leash", // word start
    ]);
    // A prefix first; then fzf prefers the tighter `lash` (one skipped
    // letter) to `the leash` (two).
    expect(
      fuzzyFilter("lsh", ["the leash", "lsh tool", "lash"], (r) => [r]),
    ).toEqual(["lsh tool", "lash", "the leash"]);
  });

  it("keeps the input order among equal scores", () => {
    const rows = ["b leash", "a leash", "c leash"];
    expect(fuzzyFilter("lea", rows, (r) => [r])).toEqual(rows);
  });
});
