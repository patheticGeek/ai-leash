import { describe, expect, it } from "vitest";
import type { WorkspaceTab } from "../../store";
import { tabAttentionThreadId, tabMention, tabThreadId } from "./tabThread";

const tab = (t: Partial<WorkspaceTab>): WorkspaceTab => ({
  id: "t",
  kind: "terminal",
  label: "Tab",
  ...t,
});

describe("tabThreadId", () => {
  it("is the open thread for its Agent tab, but not a board's", () => {
    expect(tabThreadId(tab({ kind: "primary" }), "main", false)).toBe("main");
    expect(tabThreadId(tab({ kind: "primary" }), "main", true)).toBeNull();
    expect(tabThreadId(tab({ kind: "projectthread" }), "main", true)).toBe(
      "main",
    );
  });

  it("is a side thread's or sub-agent's own thread", () => {
    const side = tab({ kind: "sidethread", sideThreadId: "side" });
    const sub = tab({ kind: "subagent", subThreadId: "sub" });
    expect(tabThreadId(side, "main", false)).toBe("side");
    expect(tabThreadId(sub, "main", false)).toBe("sub");
  });

  it("is nothing for a tab that isn't a thread", () => {
    expect(tabThreadId(tab({ kind: "terminal" }), "main", false)).toBeNull();
    expect(
      tabThreadId(tab({ kind: "file", path: "a.ts" }), "main", false),
    ).toBe(null);
  });
});

describe("tabAttentionThreadId", () => {
  it("is the thread a thread's own tab or a side thread's tab shows", () => {
    const side = tab({ kind: "sidethread", sideThreadId: "side" });
    expect(tabAttentionThreadId(tab({ kind: "primary" }), "main", false)).toBe(
      "main",
    );
    expect(
      tabAttentionThreadId(tab({ kind: "projectthread" }), "main", true),
    ).toBe("main");
    expect(tabAttentionThreadId(side, "main", false)).toBe("side");
  });

  it("is nothing for the Board or a sub-agent's tab", () => {
    const sub = tab({ kind: "subagent", subThreadId: "sub" });
    expect(
      tabAttentionThreadId(tab({ kind: "primary" }), "main", true),
    ).toBeNull();
    expect(tabAttentionThreadId(sub, "main", false)).toBeNull();
  });
});

describe("tabMention", () => {
  const of = (t: Partial<WorkspaceTab>, checkout: string | null = "/work") =>
    tabMention(tab(t), "Dev server", "main", false, checkout);

  it("is a thread tab's thread", () => {
    expect(of({ kind: "primary" })).toEqual({
      kind: "thread",
      threadId: "main",
    });
  });

  it("is a file tab's file, when it's in the checkout", () => {
    const file = { kind: "file" as const, path: "/work/src/a.ts" };
    expect(of(file)).toEqual({ kind: "file", path: "src/a.ts" });
    expect(of({ kind: "file", path: "/elsewhere/a.ts" })).toBeNull();
    expect(of(file, null)).toBeNull();
  });

  it("is the terminal of a shell's, Action's or background tab", () => {
    for (const kind of ["terminal", "action", "bgterminal"] as const) {
      expect(of({ kind, id: `${kind}:1` })).toEqual({
        kind: "terminal",
        id: `${kind}:1`,
        title: "Dev server",
      });
    }
  });

  it("is a Browser tab itself", () => {
    expect(of({ kind: "browser", id: "browser:1" })).toEqual({
      kind: "browser",
      id: "browser:1",
      title: "Dev server",
    });
  });

  it("is nothing for other tabs", () => {
    expect(of({ kind: "diff" })).toBeNull();
    expect(of({ kind: "plan" })).toBeNull();
  });
});
