import { describe, expect, it } from "vitest";
import {
  isPickedMention,
  isPickedThreadMention,
  mentionQueryAt,
  mentionSpans,
  mentionToken,
  pickedMentionBefore,
  pickedMentionsIn,
  placeMention,
  rememberMention,
  rememberThreadMention,
  threadHandle,
  threadMentionText,
} from "./mentions.ts";

const ID = "3f2a9c1e-7b4d-4e2a-9c1e-7b4d4e2a9c1e";

describe("threadMentionText", () => {
  it("writes the thread's 8-character handle, as Rust's messaging::handle", () => {
    expect(threadHandle(ID)).toBe("3f2a9c1e");
    expect(threadMentionText(ID)).toBe("@thread:3f2a9c1e");
  });

  it("keeps a short id whole", () => {
    expect(threadMentionText("abc")).toBe("@thread:abc");
  });

  it("reads back as one token Backspace can take out whole", () => {
    rememberThreadMention(ID);
    const text = `see ${threadMentionText(ID)} please`;
    const [span] = mentionSpans(text);
    expect(span).toEqual({ path: "thread:3f2a9c1e", start: 4, end: 20 });
    expect(isPickedThreadMention(span.path)).toBe(true);
    // Not a file: no file chip for it.
    expect(isPickedMention(span.path)).toBe(false);
    expect(pickedMentionsIn(text)).toEqual([]);
  });
});

describe("typing a mention", () => {
  it("knows the one before the caret", () => {
    expect(mentionQueryAt("see @lo", 7)).toEqual({ query: "lo", start: 4 });
    expect(mentionQueryAt("see @lo now", 7)).toEqual({ query: "lo", start: 4 });
    expect(mentionQueryAt("@", 1)).toEqual({ query: "", start: 0 });
    expect(mentionQueryAt("see @lo now", 11)).toBeNull();
    expect(mentionQueryAt("me@example", 10)).toBeNull();
  });

  it("puts the picked one in its place", () => {
    const mention = mentionToken("src/login.tsx");
    const placed = { text: "see @src/login.tsx now", caret: 19 };
    expect(placeMention("see @lo now", 4, 7, mention)).toEqual(placed);
    // The caret was inside the word.
    expect(placeMention("see @login now", 4, 7, mention)).toEqual(placed);
  });

  it("finds a picked one right before the caret", () => {
    rememberMention("src/a b.ts");
    const text = 'see @"src/a b.ts" and @other';
    expect(pickedMentionBefore(text, 17)).toMatchObject({ start: 4, end: 17 });
    expect(pickedMentionBefore(text, 12)).toBeNull();
    expect(pickedMentionBefore(text, text.length)).toBeNull();
  });
});
