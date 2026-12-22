import { describe, expect, it } from "vitest";
import type { DemoScenario } from "./scenario.ts";
import { scrubScenario, scrubText, scrubValue } from "./scrub.ts";

const ADA = {
  home: "/home/ada",
  projectRoot: "/home/ada/code/parser",
};

describe("scrubText", () => {
  it("keeps paths in the project, with the home folder made neutral", () => {
    expect(scrubText("Read /home/ada/code/parser/src/a.ts.", ADA)).toBe(
      "Read /home/you/code/parser/src/a.ts.",
    );
    expect(scrubText("cd /home/ada/code/parser", ADA)).toBe(
      "cd /home/you/code/parser",
    );
  });

  it("cuts paths outside the project down to their last part", () => {
    expect(scrubText("See /home/ada/secret/plans.md.", ADA)).toBe(
      "See …/plans.md.",
    );
    expect(scrubText("`/mnt/backup/ada-taxes/2025/`", ADA)).toBe("`…/2025`");
    expect(scrubText("open ~/notes/todo.txt", ADA)).toBe("open …/todo.txt");
    // A sibling whose name starts the same isn't inside.
    expect(scrubText("/home/ada/code/parser-old/x", ADA)).toBe("…/x");
  });

  it("keeps system paths, the home folder itself, and things that aren't paths", () => {
    expect(scrubText("#!/usr/bin/env node", ADA)).toBe("#!/usr/bin/env node");
    expect(scrubText("ls /home/ada", ADA)).toBe("ls /home/you");
    expect(scrubText("run /compact and/or 1/2", ADA)).toBe(
      "run /compact and/or 1/2",
    );
    expect(scrubText("https://example.com/a/b", ADA)).toBe(
      "https://example.com/a/b",
    );
    expect(scrubText("src/lib/a.ts", ADA)).toBe("src/lib/a.ts");
  });

  it("replaces the username as a word", () => {
    expect(scrubText("Signed ada (ada@host); Adam, adamant", ADA)).toBe(
      "Signed you (you@host); Adam, adamant",
    );
    expect(scrubText("x", { ...ADA, username: "geek" })).toBe("x");
    expect(scrubText("by geek", { ...ADA, username: "geek" })).toBe("by you");
  });

  it("handles a Windows home folder", () => {
    const win = {
      home: "C:\\Users\\ada",
      projectRoot: "C:\\Users\\ada\\parser",
    };
    expect(scrubText("C:\\Users\\ada\\parser\\src\\a.ts", win)).toBe(
      "C:\\Users\\you\\parser\\src\\a.ts",
    );
    expect(scrubText("C:\\Users\\ada\\Documents\\cv.pdf", win)).toBe(
      "…/cv.pdf",
    );
    expect(scrubText("C:/Users/ada/parser", win)).toBe("C:/Users/you/parser");
  });
});

describe("scrubValue", () => {
  it("scrubs every string, deep, and leaves keys and other values", () => {
    expect(
      scrubValue(
        { path: "/home/ada/x/y", n: 1, list: ["ada", null], ada: true },
        ADA,
      ),
    ).toEqual({ path: "…/y", n: 1, list: ["you", null], ada: true });
  });
});

describe("scrubScenario", () => {
  it("scrubs what's shown, never the structure", () => {
    const scenario: DemoScenario = {
      version: 1,
      title: "ada's demo",
      scenes: [
        {
          id: "ada",
          title: "In /home/ada/code/parser",
          thread: { id: "ada", title: "Fix ada's bug", project: "ada-parser" },
          steps: [
            {
              at: 0,
              kind: "user",
              action: { type: "type", text: "Look at /home/ada/other/a" },
            },
            {
              at: 1,
              kind: "event",
              event: { type: "chunk", payload: "Hi ada" },
            },
          ],
        },
      ],
    };
    const scrubbed = scrubScenario(scenario, ADA);
    expect(scrubbed.title).toBe("you's demo");
    const scene = scrubbed.scenes[0];
    expect(scene.id).toBe("ada");
    expect(scene.thread.id).toBe("ada");
    expect(scene.title).toBe("In /home/you/code/parser");
    expect(scene.thread.title).toBe("Fix you's bug");
    // `ada-parser` is a name of its own, not the username.
    expect(scene.thread.project).toBe("ada-parser");
    expect(scene.steps).toEqual([
      { at: 0, kind: "user", action: { type: "type", text: "Look at …/a" } },
      { at: 1, kind: "event", event: { type: "chunk", payload: "Hi you" } },
    ]);
  });
});
