import { describe, expect, it } from "vitest";
import {
  inlineCodeThreadMentionToken,
  splitThreadMentionTokens,
  threadIdsForHandle,
} from "./threadMentionTokens.ts";

describe("splitThreadMentionTokens", () => {
  it("takes tokens at the start or after whitespace only", () => {
    expect(
      splitThreadMentionTokens("mail@thread:eeb700b6 or @thread:eeb700b6!"),
    ).toEqual([
      "mail@thread:eeb700b6 or ",
      { handle: "eeb700b6", text: "@thread:eeb700b6", kind: "text" },
      "!",
    ]);
  });

  it("wants a hex handle of six or more", () => {
    expect(
      splitThreadMentionTokens(
        "@thread:abc12 @thread:project @thread:eeb7zz00",
      ),
    ).toEqual(["@thread:abc12 @thread:project @thread:eeb7zz00"]);
    expect(splitThreadMentionTokens("@thread:eeb700b6's")).toEqual([
      "@thread:eeb700b6's",
    ]);
  });
});

describe("inlineCodeThreadMentionToken", () => {
  it("is a link only for exactly the token", () => {
    expect(inlineCodeThreadMentionToken("@thread:eeb700b6")).toEqual({
      handle: "eeb700b6",
      text: "@thread:eeb700b6",
      kind: "code",
    });
    expect(inlineCodeThreadMentionToken("@thread:eeb700b6.")).toBeNull();
    expect(inlineCodeThreadMentionToken(" @thread:eeb700b6")).toBeNull();
    expect(inlineCodeThreadMentionToken("thread:eeb700b6")).toBeNull();
  });
});

describe("threadIdsForHandle", () => {
  it("matches an id's start, any case, and reports every match", () => {
    const ids = ["aaaaaaaa-1", "aaaaaaab-2", "bbbbbbbb-3"];
    expect(threadIdsForHandle("BBBBBB", ids)).toEqual(["bbbbbbbb-3"]);
    expect(threadIdsForHandle("aaaaaa", ids)).toEqual([
      "aaaaaaaa-1",
      "aaaaaaab-2",
    ]);
    expect(threadIdsForHandle("cccccc", ids)).toEqual([]);
  });
});
