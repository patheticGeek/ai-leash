import { describe, expect, it } from "vitest";
import type { ReviewComment } from "../types/index.ts";
import {
  diffCode,
  diffRows,
  joinHunks,
  rowsOfComment,
  targetOfRows,
} from "./diffRows.ts";
import {
  anchorComment,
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

describe("joinHunks", () => {
  it("makes a hunk that two pages split whole again", () => {
    const { header } = HUNKS[1];
    const pages = [
      [HUNKS[0], { header, text: "-gone" }],
      [
        {
          header,
          text: " end\n\\ No newline at end of file",
          isContinued: true,
        },
      ],
    ];
    expect(joinHunks(pages)).toEqual(HUNKS);
    expect(joinHunks([HUNKS])).toEqual(HUNKS);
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

const comment = (more: Partial<ReviewComment>): ReviewComment => ({
  id: "1",
  path: "a.ts",
  startLine: 2,
  endLine: 2,
  snippet: "old",
  body: "Keep this.",
  createdAtMs: 0,
  anchor: { startLine: 2, endLine: 2 },
  ...more,
});

describe("anchorComment", () => {
  const at = { startLine: 2, endLine: 3, snippet: "b\nc" };

  it("follows its lines to where they are now", () => {
    const same = { startLine: 2, endLine: 3 };
    expect(anchorComment(at, "a\nb\nc")).toEqual(same);
    expect(anchorComment(at, "a\nb \r\nc\r")).toEqual(same);
    const moved = { startLine: 4, endLine: 5 };
    expect(anchorComment(at, "a\nx\ny\nb\nc\nb\nz")).toEqual(moved);
  });

  it("is outdated, within the file, once they're gone", () => {
    const isOutdated = true;
    const old = { startLine: 2, endLine: 3, isOutdated };
    expect(anchorComment(at, "a\nx\ny\nz")).toEqual(old);
    const last = { startLine: 1, endLine: 1, isOutdated };
    expect(anchorComment(at, "a")).toEqual(last);
  });
});

// The host's own, which is what's sent, is tested for the same in
// `crates/core/src/review.rs`.
describe("the review's message", () => {
  it("is one message by file", () => {
    const at = (path: string, startLine: number, endLine: number) =>
      comment({
        path,
        body: " Keep this.\n",
        anchor: { startLine, endLine },
      });
    const comments = [at("a.ts", 5, 5), at("my b.ts", 1, 1), at("a.ts", 7, 9)];
    expect(formatReview(comments, " Thanks ")).toBe(
      [
        "Code review: 3 comments. Please address each one. The files are attached; line numbers are the file's current lines.",
        "### 1. @a.ts:5\nKeep this.",
        "### 2. @a.ts:7-9\nKeep this.",
        '### 3. @"my b.ts":1\nKeep this.',
        "### Overall\nThanks",
      ].join("\n\n"),
    );
  });

  it("attaches a file once, with each comment's lines as they are now", () => {
    const comments = [
      comment({ anchor: { startLine: 5, endLine: 5 } }),
      comment({ id: "2", anchor: { startLine: 7, endLine: 9 } }),
    ];
    expect(reviewMentions(comments)).toEqual(["a.ts"]);
    const text = formatReview(comments, " Thanks ");
    expect(text).toContain("Code review: 2 comments.");
    expect(text).toContain("### 1. @a.ts:5\nKeep this.");
    expect(text).toContain("### 2. @a.ts:7-9\nKeep this.");
    expect(text).toMatch(/### Overall\nThanks$/);
  });

  it("quotes the lines the file doesn't have any more", () => {
    const outdated = comment({
      anchor: { startLine: 2, endLine: 2, isOutdated: true },
    });
    const text = formatReview([outdated], "");
    expect(text).toContain("(outdated:");
    expect(text).toContain("```\nold\n```\nKeep this.");
  });

  it("quotes a removed line and doesn't attach the file for it", () => {
    const removed = comment({ isRemoved: true });
    expect(reviewMentions([removed])).toEqual([]);
    const text = formatReview([removed], "");
    expect(text).toContain("### 1. `a.ts` removed line 2");
    expect(text).toContain("```\nold\n```\nKeep this.");
  });

  it("quotes lines of a file outside the checkout", () => {
    const outside = comment({ path: "/elsewhere/b.ts" });
    expect(reviewMentions([outside])).toEqual([]);
    const text = formatReview([outside], "");
    expect(text).toContain("### 1. `/elsewhere/b.ts` line 2");
    expect(text).toContain("```\nold\n```");
  });
});
