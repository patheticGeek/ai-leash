import { describe, expect, it } from "vitest";
import { previewSegments } from "./previewSegments";

describe("previewSegments", () => {
  it("keeps a drawing exactly as written, its indentation too", () => {
    const drawing = "      +----+\n  ->  | ok |\n      +----+";
    expect(previewSegments(`\n${drawing}\n\n`)).toEqual([
      { text: drawing, isCode: false },
    ]);
  });

  it("takes fenced code out with its language", () => {
    expect(
      previewSegments("Before:\n\n```ts\nconst a = 1;\n\n```\n\nAfter"),
    ).toEqual([
      { text: "Before:", isCode: false },
      { text: "const a = 1;\n", isCode: true, language: "ts" },
      { text: "After", isCode: false },
    ]);
  });

  it("ends a fence only at one as long, or at the end", () => {
    expect(previewSegments("````md\n```\nx\n```\n````")).toEqual([
      { text: "```\nx\n```", isCode: true, language: "md" },
    ]);
    expect(previewSegments("```\nnever closed")).toEqual([
      { text: "never closed", isCode: true },
    ]);
  });

  it("leaves markup as text", () => {
    expect(previewSegments("<b>hi</b>")).toEqual([
      { text: "<b>hi</b>", isCode: false },
    ]);
  });
});
