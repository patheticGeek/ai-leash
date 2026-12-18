import { describe, expect, it } from "vitest";
import { formatQuote, insertQuote } from "./quote";

describe("formatQuote", () => {
  it("quotes every line and ends in a blank line", () => {
    expect(formatQuote("one\ntwo")).toBe("> one\n> two\n\n");
  });

  it("turns blank lines into a bare >", () => {
    expect(formatQuote("one\n\n  \ntwo")).toBe("> one\n>\n>\n> two\n\n");
  });

  it("trims trailing whitespace", () => {
    expect(formatQuote("one  \ntwo\n\n  ")).toBe("> one\n> two\n\n");
  });

  it("drops the zero-width spaces code blocks pad empty lines with", () => {
    expect(formatQuote("one\n\u200b\ntwo\n\u200b")).toBe("> one\n>\n> two\n\n");
  });

  it("handles CRLF", () => {
    expect(formatQuote("one\r\ntwo")).toBe("> one\n> two\n\n");
  });
});

describe("insertQuote", () => {
  it("fills an empty box", () => {
    expect(insertQuote("", 0, 0, "hi")).toEqual({
      value: "> hi\n\n",
      caret: 6,
    });
  });

  it("starts a new line after text that doesn't end in one", () => {
    const r = insertQuote("reply", 5, 5, "hi");
    expect(r.value).toBe("reply\n> hi\n\n");
    expect(r.caret).toBe(r.value.length);
  });

  it("adds no newline after one", () => {
    expect(insertQuote("reply\n", 6, 6, "hi").value).toBe("reply\n> hi\n\n");
  });

  it("inserts at the caret, keeping the text after it", () => {
    const r = insertQuote("ab\ncd", 3, 3, "hi");
    expect(r.value).toBe("ab\n> hi\n\ncd");
    expect(r.value.slice(r.caret)).toBe("cd");
  });

  it("replaces a selection in the box", () => {
    expect(insertQuote("ab\nXX", 3, 5, "hi").value).toBe("ab\n> hi\n\n");
  });
});
