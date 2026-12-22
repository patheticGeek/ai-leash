import { describe, expect, it } from "vitest";
import {
  isPickedMention,
  isPickedThreadMention,
  mentionSpans,
  pickedMentionsIn,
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
