import { describe, expect, it } from "vitest";
import {
  pickedThreadsIn,
  rememberThreadMention,
  splitInlineMentions,
  splitMentions,
  threadMentionText,
} from "./mentions.ts";

// The trailers as `mentions.rs` and `board/thread_mentions.rs` write them.
const threadMentions = (ids: string[], inner = "") =>
  `\n\n<ai-leash-thread-mentions ids='${JSON.stringify(ids)}'>${inner}</ai-leash-thread-mentions>`;
const files = (paths: string[], inner = "") =>
  `\n\n<ai-leash-mentions paths='${JSON.stringify(paths)}'>${inner}</ai-leash-mentions>`;

describe("splitMentions with thread mentions", () => {
  it("hides the thread-mentions trailer and returns its ids", () => {
    const text = "compare @thread:aaaaaaaa";
    expect(
      splitMentions(text + threadMentions(["aaaaaaaa-1111"], "summary")),
    ).toEqual({
      text,
      mentions: [],
      threads: ["aaaaaaaa-1111"],
      terminals: [],
      browsers: [],
    });
  });

  it("reads a message stored with the old @chat: token and trailer", () => {
    const text = "compare @chat:aaaaaaaa";
    const old = `\n\n<ai-leash-chat-refs ids='["aaaaaaaa-1111"]'>x</ai-leash-chat-refs>`;
    expect(splitMentions(text + old)).toEqual({
      text,
      mentions: [],
      threads: ["aaaaaaaa-1111"],
      terminals: [],
      browsers: [],
    });
    expect(splitInlineMentions(text, [], ["aaaaaaaa-1111"])).toEqual([
      "compare ",
      { thread: "aaaaaaaa-1111", handle: "aaaaaaaa" },
    ]);
  });

  it("reads a message stored with the interim thread-refs trailer", () => {
    const text = "compare @thread:aaaaaaaa";
    const old = `\n\n<ai-leash-thread-refs ids='["aaaaaaaa-1111"]'>x</ai-leash-thread-refs>`;
    expect(splitMentions(text + old)).toEqual({
      text,
      mentions: [],
      threads: ["aaaaaaaa-1111"],
      terminals: [],
      browsers: [],
    });
  });

  it("splits both trailers when a message has both", () => {
    const text = "see @thread:aaaaaaaa and @a.ts";
    const stored =
      text + threadMentions(["aaaaaaaa-1111"]) + files(["a.ts"], "x");
    expect(splitMentions(stored)).toEqual({
      text,
      mentions: ["a.ts"],
      threads: ["aaaaaaaa-1111"],
      terminals: [],
      browsers: [],
    });
  });

  it("leaves a message without trailers alone", () => {
    expect(splitMentions("plain")).toEqual({
      text: "plain",
      mentions: [],
      threads: [],
      terminals: [],
      browsers: [],
    });
    expect(splitMentions(`x${files(["b/"])}`)).toEqual({
      text: "x",
      mentions: ["b/"],
      threads: [],
      terminals: [],
      browsers: [],
    });
  });
});

const A = "aaaaaaaa-1111-2222-3333-444444444444";
// A handle of digits only, which must not read as a file's `:lines`.
const D = "12345678-1111-2222-3333-444444444444";

describe("splitInlineMentions with thread mentions", () => {
  it("cuts out a token whose handle starts one of the message's threads", () => {
    expect(
      splitInlineMentions("compare @thread:aaaaaaaa, please", [], [A]),
    ).toEqual(["compare ", { thread: A, handle: "aaaaaaaa" }, ", please"]);
  });

  it("takes an all-digit handle as a thread, not lines", () => {
    expect(splitInlineMentions("@thread:12345678.", [], [D])).toEqual([
      { thread: D, handle: "12345678" },
      ".",
    ]);
  });

  it("takes the whole id and any case", () => {
    expect(splitInlineMentions(`@thread:${A}`, [], [A])).toEqual([
      { thread: A, handle: A },
    ]);
    expect(splitInlineMentions("@thread:AAAAAAAA", [], [A])).toEqual([
      { thread: A, handle: "AAAAAAAA" },
    ]);
  });

  it("leaves tokens naming no mentioned thread as text", () => {
    // Another thread, too short a handle, not after a space, no threads at all.
    for (const [text, threads] of [
      ["see @thread:bbbbbbbb", [A]],
      ["see @thread:aaaa", [A]],
      ["mail@thread:aaaaaaaa", [A]],
      ["see @thread:aaaaaaaa", []],
    ] as const) {
      expect(splitInlineMentions(text, [], threads)).toEqual([text]);
    }
  });

  it("splits files and threads in the same text", () => {
    expect(
      splitInlineMentions("@a.ts:3-4 and @thread:aaaaaaaa", ["a.ts"], [A]),
    ).toEqual([
      { path: "a.ts", startLine: 3, endLine: 4 },
      " and ",
      { thread: A, handle: "aaaaaaaa" },
    ]);
  });

  it("still splits file mentions without threads", () => {
    expect(
      splitInlineMentions('see @"my file.md" and @b/', ["my file.md", "b/"]),
    ).toEqual(["see ", { path: "my file.md" }, " and ", { path: "b/" }]);
  });
});

describe("pickedThreadsIn", () => {
  it("gives the full ids of the picked threads a text has tokens for", () => {
    rememberThreadMention(A);
    const text = `see ${threadMentionText(A)}. and @thread:bbbbbbbb`;
    expect(pickedThreadsIn(text)).toEqual([A]);
    expect(pickedThreadsIn("nothing here")).toEqual([]);
  });
});
