import { describe, expect, it } from "vitest";
import {
  splitInlineMentions,
  splitMentions,
  tabHandle,
  tabMentionsOf,
  tabMentionText,
} from "./mentions.ts";

const SHELL = "terminal:1a2b3c4d-7b4d-4e2a-9c1e-7b4d4e2a9c1e";
const TAB = "browser:9f8e7d6c-7b4d-4e2a-9c1e-7b4d4e2a9c1e";

// The trailers as `tab_mentions.rs` writes them.
const items = (kind: string, list: object[]) =>
  `\n\n<ai-leash-${kind}-mentions items='${JSON.stringify(list)}'>x</ai-leash-${kind}-mentions>`;
const shell = { handle: "1a2b3c4d", title: "Terminal 2" };
const page = { handle: "9f8e7d6c", title: "Cart" };
const task = { handle: "5e6f7a8b", title: "Task 12 · Ship it" };

describe("terminal and Browser tab mentions", () => {
  it("writes the start of the tab's id as its handle", () => {
    expect(tabHandle(SHELL)).toBe("1a2b3c4d");
    expect(tabHandle("bgterminal:cafe0123")).toBe("cafe0123");
    expect(tabHandle("action:dev")).toBe("dev");
    expect(tabMentionText("terminal", SHELL)).toBe("@terminal:1a2b3c4d");
    expect(tabMentionText("browser", TAB)).toBe("@browser:9f8e7d6c");
  });

  it("splits the trailers off a stored message", () => {
    const text = "see @terminal:1a2b3c4d and @browser:9f8e7d6c";
    const stored =
      text +
      items("terminal", [{ ...shell, kind: "shell", id: SHELL }]) +
      items("browser", [{ ...page, kind: "browser", id: TAB }]) +
      items("task", [task]) +
      `\n\n<ai-leash-mentions paths='["a.ts"]'></ai-leash-mentions>`;
    expect(splitMentions(stored)).toEqual({
      text,
      mentions: ["a.ts"],
      threads: [],
      terminals: [shell],
      browsers: [page],
      tasks: [task],
    });
    // One inside an attached file says nothing.
    const inFile = `hi\n\n<ai-leash-mentions paths='["a"]'>${items("terminal", [shell])}`;
    expect(splitMentions(inFile).terminals).toEqual([]);
  });

  it("cuts the tokens out of the text, before any line numbers", () => {
    const tabs = tabMentionsOf(
      [shell, { handle: "12345678", title: "Build" }],
      [page],
    );
    expect(
      splitInlineMentions(
        "@terminal:1A2B3C4D, @terminal:12345678 @browser:9f8e7d6c. @browser:0000",
        [],
        [],
        tabs,
      ),
    ).toEqual([
      { tab: "terminal", ...shell },
      ", ",
      { tab: "terminal", handle: "12345678", title: "Build" },
      " ",
      { tab: "browser", ...page },
      ". @browser:0000",
    ]);
  });
});
