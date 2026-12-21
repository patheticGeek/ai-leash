import { describe, expect, it } from "vitest";
import { splitMentions } from "./mentions";

// The trailers as `mentions.rs` and `board/chat_refs.rs` write them.
const refs = (ids: string[], inner = "") =>
  `\n\n<ai-leash-chat-refs ids='${JSON.stringify(ids)}'>${inner}</ai-leash-chat-refs>`;
const files = (paths: string[], inner = "") =>
  `\n\n<ai-leash-mentions paths='${JSON.stringify(paths)}'>${inner}</ai-leash-mentions>`;

describe("splitMentions with chat references", () => {
  it("hides the chat-refs trailer and returns its ids", () => {
    const text = "compare @chat:aaaaaaaa";
    expect(splitMentions(text + refs(["aaaaaaaa-1111"], "summary"))).toEqual({
      text,
      mentions: [],
      chats: ["aaaaaaaa-1111"],
    });
  });

  it("splits both trailers when a message has both", () => {
    const text = "see @chat:aaaaaaaa and @a.ts";
    const stored = text + refs(["aaaaaaaa-1111"]) + files(["a.ts"], "x");
    expect(splitMentions(stored)).toEqual({
      text,
      mentions: ["a.ts"],
      chats: ["aaaaaaaa-1111"],
    });
  });

  it("leaves a message without trailers alone", () => {
    expect(splitMentions("plain")).toEqual({
      text: "plain",
      mentions: [],
      chats: [],
    });
    expect(splitMentions(`x${files(["b/"])}`)).toEqual({
      text: "x",
      mentions: ["b/"],
      chats: [],
    });
  });
});
