import { describe, expect, it } from "vitest";
import {
  insertMentionAt,
  mentionQueryAt,
  mentionToken,
  placeMention,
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
});

describe("insertMentionAt", () => {
  it("spaces the mention off and leaves the caret after it", () => {
    expect(insertMentionAt("see", 3, "@a")).toEqual({
      text: "see @a ",
      caret: 7,
    });
    expect(insertMentionAt("see  now", 4, "@a").text).toBe("see @a  now");
    expect(insertMentionAt("", 0, "@a").text).toBe("@a ");
  });
});
