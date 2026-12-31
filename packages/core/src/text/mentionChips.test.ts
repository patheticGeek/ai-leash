import { describe, expect, it } from "vitest";
import {
  browserChip,
  browserTabNamed,
  canOpenMention,
  droppedChip,
  fileChip,
  handleNames,
  type MentionData,
  mentionableTerminals,
  mentionedIn,
  mentionNeeds,
  mentionResolver,
  mentionTokens,
  type ResolveMention,
  taskChip,
  terminalChip,
  terminalNamed,
  threadChip,
} from "./mentionChips.ts";
import { taskMentionText } from "./mentions.ts";

const written = (text: string) =>
  mentionTokens(text).map(({ start, end, ref }) => [
    text.slice(start, end),
    ref,
  ]);

describe("mentionTokens", () => {
  it("finds each kind, without the punctuation after it", () => {
    const text =
      'in @terminal:3f9a2c1b, @thread:8d21e0aa. (see @browser:c71b44e2) @src/a.ts:12-18, @"a b.ts":3 and @chat:8d21e0aa';
    expect(written(text)).toEqual([
      ["@terminal:3f9a2c1b", { kind: "terminal", handle: "3f9a2c1b" }],
      ["@thread:8d21e0aa", { kind: "thread", handle: "8d21e0aa" }],
      ["@browser:c71b44e2", { kind: "browser", handle: "c71b44e2" }],
      [
        "@src/a.ts:12-18",
        { kind: "file", path: "src/a.ts", startLine: 12, endLine: 18 },
      ],
      [
        '@"a b.ts":3',
        { kind: "file", path: "a b.ts", startLine: 3, endLine: 3 },
      ],
      ["@chat:8d21e0aa", { kind: "thread", handle: "8d21e0aa" }],
    ]);
  });

  it("takes no token from inside a word, or an unfinished one", () => {
    expect(mentionTokens("mail@host.com @ @terminal: @thread:xy")).toEqual([]);
  });
});

const TASK = { number: 12, label: "ENG-482", title: "Ship it" };

describe("a task's chip", () => {
  it("has its ID, or else its number, and its title", () => {
    expect(taskChip("a1b2c3d4", TASK)).toEqual({
      kind: "task",
      label: "ENG-482 · Ship it",
      detail: "Task · ENG-482 · Ship it",
    });
    expect(taskChip("a1b2c3d4", { number: 12, title: "Ship it" }).label).toBe(
      "Task 12 · Ship it",
    );
    expect(taskChip("a1b2c3d4", null)).toMatchObject({
      label: "Task a1b2c3d4 (deleted)",
      state: "gone",
    });
    expect(taskChip("a1b2c3d4", undefined).state).toBe("unknown");
  });

  it("is written as the start of its id", () => {
    const token = taskMentionText("a1b2c3d4-0000-4000-8000-000000000000");
    expect(token).toBe("@task:a1b2c3d4");
    expect(mentionTokens(`do ${token}.`)[0].ref).toEqual({
      kind: "task",
      handle: "a1b2c3d4",
    });
  });
});

describe("a chip's words", () => {
  it("names what's there, with its full name on hover", () => {
    expect(terminalChip("3f9a2c1b", "Terminal 2")).toEqual({
      kind: "terminal",
      label: "Terminal 2",
      detail: "Terminal · Terminal 2",
    });
    expect(
      browserChip("c71b44e2", {
        title: "AI Leash",
        address: "http://localhost:1420/",
      }),
    ).toEqual({
      kind: "browser",
      label: "AI Leash",
      detail: "Browser tab · http://localhost:1420/",
    });
    expect(browserChip("c71b44e2", { title: "" }).label).toBe("New tab");
    expect(threadChip("8d21e0aa", { id: "8d21e0aa-1", label: "Fix" })).toEqual({
      kind: "thread",
      label: "Fix",
      detail: "Thread · Fix",
      threadId: "8d21e0aa-1",
    });
    expect(
      fileChip(
        { kind: "file", path: "src/ui/TabDnd.tsx", startLine: 4, endLine: 9 },
        "file",
      ),
    ).toEqual({
      kind: "file",
      label: "TabDnd.tsx:4-9",
      detail: "File · src/ui/TabDnd.tsx",
    });
    expect(fileChip({ kind: "file", path: "src/ui/" }, "folder").label).toBe(
      "ui/",
    );
  });

  it("shows the handle of one that's gone, or can't be named", () => {
    expect(terminalChip("3f9a2c1b", null)).toEqual({
      kind: "terminal",
      label: "Terminal 3f9a2c1b (closed)",
      detail: "Terminal · closed",
      state: "gone",
    });
    expect(threadChip("8d21e0aa", null).label).toBe(
      "Thread 8d21e0aa (deleted)",
    );
    expect(browserChip("c71b44e2", undefined)).toEqual({
      kind: "browser",
      label: "Browser tab c71b44e2",
      detail: "Browser tab c71b44e2",
      state: "unknown",
    });
  });

  it("matches a handle to an id's start, as the host does", () => {
    const id = "terminal:1a2b3c4d-0000-4000-8000-000000000000";
    expect(handleNames("1A2B3C4D", id)).toBe(true);
    expect(handleNames("1a2b3", id)).toBe(false);
    expect(handleNames("dev", "action:dev")).toBe(true);
  });
});

describe("mentionedIn", () => {
  const resolve: ResolveMention = (ref) => {
    if (ref.kind === "file") {
      return ref.path === "a.ts" ? fileChip(ref, "file") : null;
    }
    if (ref.kind === "thread") {
      return threadChip(ref.handle, { id: `${ref.handle}-full`, label: "T" });
    }
    if (ref.kind === "terminal") {
      return terminalChip(
        ref.handle,
        ref.handle === "gone00" ? null : "Terminal 2",
      );
    }
    if (ref.kind === "task") {
      return taskChip(ref.handle, ref.handle === "gone00" ? null : TASK);
    }
    return browserChip(ref.handle, { title: "Cart" });
  };

  it("lists what's there, each once", () => {
    const text =
      "@a.ts @a.ts:3 @nope @thread:abcdef @terminal:123456 @terminal:gone00 @browser:654321 @task:a1b2c3 @task:gone00";
    expect(mentionedIn(text, resolve)).toEqual({
      files: ["a.ts"],
      threads: ["abcdef-full"],
      terminals: [{ handle: "123456", title: "Terminal 2" }],
      browsers: [{ handle: "654321", title: "Cart" }],
      tasks: [{ handle: "a1b2c3", title: "ENG-482 · Ship it" }],
    });
    expect(mentionedIn("plain @nope", resolve)).toEqual({});
  });
});

const SHELL = "terminal:3f9a2c1b-0000-4000-8000-000000000000";
const RUN = "cafe0123-0000-4000-8000-000000000000";
const PAGE = "browser:c71b44e2-0000-4000-8000-000000000000";

// The app just after it was opened again: the host has its shells and Actions,
// the tabs are those that were saved, and no agent's terminal lives on.
const reopened: MentionData = {
  thread: (handle) =>
    handle === "8d21e0aa" ? { id: "8d21e0aa-1", label: "Fix" } : null,
  tabs: [
    { id: `bgterminal:${RUN}`, kind: "output", title: "Dev server" },
    { id: PAGE, kind: "browser", title: "Cart", address: "http://a/" },
  ],
  shells: [{ terminalId: SHELL, number: 2, status: "running" }],
  background: [],
  actions: [],
  folder: (path) =>
    path === "" ? [{ name: "src", isDir: true }] : [{ name: "a.ts" }],
};

const labels = (data: MentionData, text: string) =>
  mentionTokens(text).map(({ ref }) => {
    const chip = mentionResolver(data)(ref);
    return chip && [chip.label, chip.state ?? "there"];
  });

describe("mentionResolver", () => {
  const text =
    "@terminal:3f9a2c1b @terminal:cafe0123 @browser:c71b44e2 @thread:8d21e0aa @src @src/a.ts @src/b.ts";

  it("names what's there after a restart, from what the app has", () => {
    expect(labels(reopened, text)).toEqual([
      ["Terminal 2", "there"],
      ["Terminal cafe0123 (closed)", "gone"],
      ["Cart", "there"],
      ["Fix", "there"],
      ["src/", "there"],
      ["a.ts", "there"],
      null,
    ]);
  });

  it("calls nothing closed before the host has told of it", () => {
    const loading = { ...reopened, shells: undefined, tabs: undefined };
    expect(labels(loading, "@terminal:3f9a2c1b @browser:c71b44e2")).toEqual([
      ["Terminal 3f9a2c1b", "unknown"],
      ["Browser tab c71b44e2", "unknown"],
    ]);
  });

  it("says what has to be read", () => {
    expect(mentionNeeds("@src/a.ts @b @../up @/etc @thread:8d21e0aa")).toEqual({
      threads: ["8d21e0aa"],
      tasks: [],
      folders: ["src", ""],
      terminals: false,
      browsers: false,
    });
  });
});

describe("what a chip opens", () => {
  it("says which terminal or Browser tab a handle names", () => {
    expect(terminalNamed(reopened, "3f9a2c1b")).toMatchObject({
      source: "shell",
      id: SHELL,
      name: "Terminal 2",
    });
    const action = { id: "dev", name: "Dev", command: "pnpm dev" };
    expect(terminalNamed({ ...reopened, actions: [action] }, "dev")).toEqual({
      source: "action",
      id: "dev",
      name: "Dev",
    });
    // Its tab outlives a background terminal, which there's nothing left of.
    expect(terminalNamed(reopened, "cafe0123")).toBeNull();
    // A shell of another checkout has only its tab here.
    expect(
      terminalNamed(
        {
          ...reopened,
          shells: [],
          tabs: [{ id: SHELL, kind: "terminal", title: "Other" }],
        },
        "3f9a2c1b",
      ),
    ).toEqual({ source: "tab", id: SHELL, name: "Other" });
    expect(browserTabNamed(reopened.tabs, "c71b44e2")?.id).toBe(PAGE);
    expect(browserTabNamed([], "c71b44e2")).toBeNull();
    expect(browserTabNamed(undefined, "c71b44e2")).toBeUndefined();
  });

  it("opens only what's there, and no folder", () => {
    expect(canOpenMention(terminalChip("3f9a2c1b", "Terminal 2"))).toBe(true);
    expect(canOpenMention(terminalChip("3f9a2c1b", null))).toBe(false);
    expect(canOpenMention(browserChip("c71b44e2", undefined))).toBe(false);
    const ref = { kind: "file", path: "src" } as const;
    expect(canOpenMention(fileChip(ref, "folder"))).toBe(false);
    expect(canOpenMention(fileChip(ref, "file"))).toBe(true);
  });
});

describe("mentionableTerminals", () => {
  it("lists shells, Actions with output and background terminals by their chips' names", () => {
    const action = { id: "dev", name: "Dev", command: "pnpm dev" };
    const run = { terminalId: "r", status: "running", startedAt: 1 } as const;
    const data: MentionData = {
      ...reopened,
      actions: [
        { ...action, run },
        { ...action, id: "test", name: "Test" },
      ],
      background: [
        {
          id: RUN,
          threadId: "t",
          command: "sleep 9",
          cwd: "/r",
          status: "running",
          startedAt: 1,
        },
      ],
    };
    expect(mentionableTerminals(data)).toEqual([
      { id: SHELL, name: "Terminal 2", source: "shell" },
      { id: "dev", name: "Dev", source: "action" },
      { id: RUN, name: "sleep 9", source: "background" },
    ]);
  });
});

describe("droppedChip", () => {
  it("is what the lookup makes of the token, and a file's by its path", () => {
    const resolve = mentionResolver(reopened);
    const label = (token: string) => droppedChip(token, resolve)?.chip.label;
    expect(label("@browser:c71b44e2")).toBe("Cart");
    expect(label("@node_modules/a.js")).toBe("a.js");
    expect(label("@docs/")).toBe("docs/");
    expect(droppedChip("@thread:8d21e0aa", undefined)?.chip.state).toBe(
      "unknown",
    );
    expect(droppedChip("no mention", resolve)).toBeNull();
  });
});
