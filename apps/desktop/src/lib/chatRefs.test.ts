import { describe, expect, it } from "vitest";
import {
  chatMentionToken,
  pickedChatsIn,
  rememberChatMention,
  splitInlineMentions,
  splitMentions,
} from "./mentions";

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

const A = "aaaaaaaa-1111-2222-3333-444444444444";
// A handle of digits only, which must not read as a file's `:lines`.
const D = "12345678-1111-2222-3333-444444444444";

describe("splitInlineMentions with chat references", () => {
  it("cuts out a token whose handle starts one of the message's chats", () => {
    expect(
      splitInlineMentions("compare @chat:aaaaaaaa, please", [], [A]),
    ).toEqual(["compare ", { chat: A, handle: "aaaaaaaa" }, ", please"]);
  });

  it("takes an all-digit handle as a chat, not lines", () => {
    expect(splitInlineMentions("@chat:12345678.", [], [D])).toEqual([
      { chat: D, handle: "12345678" },
      ".",
    ]);
  });

  it("takes the whole id and any case", () => {
    expect(splitInlineMentions(`@chat:${A}`, [], [A])).toEqual([
      { chat: A, handle: A },
    ]);
    expect(splitInlineMentions("@chat:AAAAAAAA", [], [A])).toEqual([
      { chat: A, handle: "AAAAAAAA" },
    ]);
  });

  it("leaves tokens naming no referenced chat as text", () => {
    // Another chat, too short a handle, not after a space, no chats at all.
    for (const [text, chats] of [
      ["see @chat:bbbbbbbb", [A]],
      ["see @chat:aaaa", [A]],
      ["mail@chat:aaaaaaaa", [A]],
      ["see @chat:aaaaaaaa", []],
    ] as const) {
      expect(splitInlineMentions(text, [], chats)).toEqual([text]);
    }
  });

  it("splits files and chats in the same text", () => {
    expect(
      splitInlineMentions("@a.ts:3-4 and @chat:aaaaaaaa", ["a.ts"], [A]),
    ).toEqual([
      { path: "a.ts", startLine: 3, endLine: 4 },
      " and ",
      { chat: A, handle: "aaaaaaaa" },
    ]);
  });

  it("still splits file mentions without chats", () => {
    expect(
      splitInlineMentions('see @"my file.md" and @b/', ["my file.md", "b/"]),
    ).toEqual(["see ", { path: "my file.md" }, " and ", { path: "b/" }]);
  });
});

describe("pickedChatsIn", () => {
  it("gives the full ids of the picked chats a text has tokens for", () => {
    rememberChatMention(A);
    const text = `see ${chatMentionToken(A)}. and @chat:bbbbbbbb`;
    expect(pickedChatsIn(text)).toEqual([A]);
    expect(pickedChatsIn("nothing here")).toEqual([]);
  });
});
