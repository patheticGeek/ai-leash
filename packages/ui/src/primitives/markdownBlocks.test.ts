import { describe, expect, it } from "vitest";
import { createBlockSplitter } from "./markdownBlocks";

/** The blocks of `text` after it came a character at a time. */
function typed(text: string) {
  const split = createBlockSplitter();
  let blocks: string[] = [];
  for (let end = 1; end <= text.length; end++) {
    blocks = split(text.slice(0, end));
    expect(blocks.join("")).toBe(text.slice(0, end));
  }
  return blocks;
}

describe("createBlockSplitter", () => {
  it("cuts a reply between its top-level blocks", () => {
    expect(typed("# Title\n\nOne\ntwo.\n\n- a\n- b\n\nThree.\n")).toEqual([
      "# Title\n\n",
      "One\ntwo.\n\n",
      "- a\n- b\n\n",
      "Three.\n",
    ]);
  });

  it("keeps a fenced block's blank lines in it", () => {
    const code = "```ts\nconst a = 1;\n\nconst b = 2;\n```\n\n";
    expect(typed(`Here:\n\n${code}Done.\n`)).toEqual([
      "Here:\n\n",
      code,
      "Done.\n",
    ]);
  });

  it("keeps a fence opened beside a list marker whole", () => {
    const list = "- ```\n  code\n  ```\n\n";
    const code = "```\na\n\nb\n```\n";
    expect(typed(list + code)).toEqual([list, code]);
  });

  it("keeps a list with blank lines between its items in one block", () => {
    const list = "1. one\n\n2. two\n\n   more of two\n\n3. three\n\n";
    expect(typed(`${list}After.\n`)).toEqual([list, "After.\n"]);
  });

  it("leaves a table and the line that makes it one together", () => {
    expect(typed("Totals\n\n| a |\n| - |\n| 1 |\n")).toEqual([
      "Totals\n\n",
      "| a |\n| - |\n| 1 |\n",
    ]);
  });

  it("gives up on a text with a definition", () => {
    const text = "See [the docs][d].\n\nMore.\n\n[d]: https://example.com\n";
    expect(typed(text)).toEqual([text]);
  });

  it("gives up on a text with a footnote", () => {
    const text = "Fast.[^1]\n\nMore.\n\n[^1]: Measured once.\n";
    expect(typed(text)).toEqual([text]);
  });

  it("starts over when the text isn't what it was longer", () => {
    const split = createBlockSplitter();
    split("One.\n\nTwo.\n\nThree.\n");
    expect(split("Other.\n\nText.\n")).toEqual(["Other.\n\n", "Text.\n"]);
  });
});
