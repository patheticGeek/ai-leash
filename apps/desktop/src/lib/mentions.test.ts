import { describe, expect, it } from "vitest";
import {
  chatHandle,
  chatMentionToken,
  isPickedChatMention,
  isPickedMention,
  mentionSpans,
  pickedMentionsIn,
  rememberChatMention,
} from "./mentions";

const ID = "3f2a9c1e-7b4d-4e2a-9c1e-7b4d4e2a9c1e";

describe("chatMentionToken", () => {
  it("writes the chat's 8-character handle, as Rust's messaging::handle", () => {
    expect(chatHandle(ID)).toBe("3f2a9c1e");
    expect(chatMentionToken(ID)).toBe("@chat:3f2a9c1e");
  });

  it("keeps a short id whole", () => {
    expect(chatMentionToken("abc")).toBe("@chat:abc");
  });

  it("reads back as one token Backspace can take out whole", () => {
    rememberChatMention(ID);
    const text = `see ${chatMentionToken(ID)} please`;
    const [span] = mentionSpans(text);
    expect(span).toEqual({ path: "chat:3f2a9c1e", start: 4, end: 18 });
    expect(isPickedChatMention(span.path)).toBe(true);
    // Not a file: no file chip for it.
    expect(isPickedMention(span.path)).toBe(false);
    expect(pickedMentionsIn(text)).toEqual([]);
  });
});
