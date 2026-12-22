import { describe, expect, it } from "vitest";
import { emojiQueryAt, loadEmoji, matchEmoji } from "./emoji.ts";

const queryIn = (text: string) => emojiQueryAt(text, text.length);

describe("emojiQueryAt", () => {
  it("finds a shortcode at the start, after a space or a bracket", () => {
    expect(queryIn(":ta")).toEqual({ start: 0, name: "ta", isClosed: false });
    expect(queryIn("done :Tada")?.name).toBe("tada");
    expect(queryIn("(:+1")).toEqual({ start: 1, name: "+1", isClosed: false });
    expect(queryIn("ok :tada:")).toEqual({
      start: 3,
      name: "tada",
      isClosed: true,
    });
  });

  it("only looks before the caret", () => {
    expect(emojiQueryAt(":tada and more", 3)?.name).toBe("ta");
  });

  it("leaves other colons alone", () => {
    for (const text of [
      "at 16:30",
      "std::vec",
      " ::before",
      "note: this",
      ":D",
      "@thread:1a2b",
      "https://x",
      ":tada: ",
      "!echo :ta",
    ]) {
      expect(queryIn(text), text).toBeNull();
    }
  });
});

describe("matchEmoji", () => {
  const search = async (text: string) => {
    const query = queryIn(text);
    return query
      ? matchEmoji(await loadEmoji(), query).map((e) => e.emoji)
      : [];
  };

  it("puts the shortcode itself first, then what starts with it", async () => {
    expect((await search(":heart"))[0]).toBe("❤️");
    expect((await search(":tad"))[0]).toBe("🎉");
    expect((await search(":+1"))[0]).toBe("👍");
  });

  it("finds by a later word and by tag", async () => {
    expect(await search(":eyes")).toContain("😍");
    expect(await search(":hooray")).toContain("🎉");
  });

  it("has the emoji GitHub has no shortcode for yet", async () => {
    expect((await search(":orca"))[0]).toBe("🫍");
    expect((await search(":lighthouse"))[0]).toBe("🛙");
  });

  it("wants the exact shortcode once it's closed", async () => {
    expect(await search(":tada:")).toEqual(["🎉"]);
    expect(await search(":tad:")).toEqual([]);
  });
});
