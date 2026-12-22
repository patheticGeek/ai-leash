import { describe, expect, it } from "vitest";
import { diffCode, diffRows, rowsOfComment, targetOfRows } from "./diffRows.ts";
import {
  type AnchoredComment,
  formatReview,
  reviewMentions,
} from "./reviewComments.ts";

const HUNKS = [
  { header: "@@ -1,3 +1,3 @@", text: " a\n-old\n+new\n b" },
  {
    header: "@@ -10,2 +10 @@ fn",
    text: "-gone\n end\n\\ No newline at end of file",
  },
];
// 0 @@, 1 a, 2 -old, 3 +new, 4 b, 5 @@, 6 -gone, 7 end, 8 \ note
const ROWS = diffRows(HUNKS);

describe("diffRows", () => {
  it("numbers each side, in step with the code shown", () => {
    expect(ROWS).toHaveLength(diffCode(HUNKS).split("\n").length);
    expect(ROWS.map((r) => [r.oldLine, r.newLine])).toEqual([
      [undefined, undefined],
      [1, 1],
      [2, undefined],
      [undefined, 2],
      [3, 3],
      [undefined, undefined],
      [10, undefined],
      [11, 10],
      [undefined, undefined],
    ]);
  });
});

describe("targetOfRows", () => {
  it("is the current file's lines, dragged either way", () => {
    const target = { startLine: 1, endLine: 2, snippet: "a\nnew" };
    expect(targetOfRows(ROWS, 1, 3)).toEqual(target);
    expect(targetOfRows(ROWS, 3, 1)).toEqual(target);
  });

  it("is the old lines when only removed ones are picked", () => {
    expect(targetOfRows(ROWS, 2, 2)).toEqual({
      startLine: 2,
      endLine: 2,
      snippet: "old",
      isRemoved: true,
    });
  });

  it("stays in its hunk, and off the @@ line", () => {
    expect(targetOfRows(ROWS, 4, 7)).toMatchObject({
      startLine: 3,
      endLine: 3,
    });
    expect(targetOfRows(ROWS, 0, 3)).toBeNull();
  });
});

describe("rowsOfComment", () => {
  it("finds the rows a target was picked from", () => {
    for (const [from, to] of [
      [1, 4],
      [2, 2],
      [6, 6],
      [7, 7],
    ] as const) {
      const target = targetOfRows(ROWS, from, to);
      if (!target) throw new Error("no target");
      expect(rowsOfComment(ROWS, target)).toEqual({ first: from, last: to });
    }
  });

  it("is null for lines the diff doesn't show", () => {
    const at = { startLine: 6, endLine: 6, snippet: "x" };
    expect(rowsOfComment(ROWS, at)).toBeNull();
    expect(rowsOfComment(ROWS, { ...at, isRemoved: true })).toBeNull();
  });
});

describe("a removed line's comment in the review", () => {
  it("quotes the line and doesn't attach the file for it", () => {
    const comment: AnchoredComment = {
      comment: {
        id: "1",
        path: "/r/a.ts",
        startLine: 2,
        endLine: 2,
        snippet: "old",
        body: "Keep this.",
        createdAt: 0,
        isRemoved: true,
      },
      anchor: { startLine: 2, endLine: 2, outdated: false },
      code: "old",
      relPath: "a.ts",
    };
    expect(reviewMentions([comment])).toEqual([]);
    const text = formatReview([comment], "");
    expect(text).toContain("### 1. `a.ts` removed line 2");
    expect(text).toContain("```\nold\n```\nKeep this.");
  });
});
