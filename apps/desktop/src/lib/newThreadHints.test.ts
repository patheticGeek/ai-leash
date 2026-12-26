import {
  searchableSettings,
  THREAD_DEFAULT_ROLES,
} from "@ai-leash/ui/settings";
import { describe, expect, it } from "vitest";
import { NEW_THREAD_HINTS, offeredHints } from "./newThreadHints";

const ids = (hints: { id: string }[]) => hints.map((h) => h.id);

describe("newThreadHints", () => {
  it("lists the hints most important first", () => {
    expect(ids(NEW_THREAD_HINTS)).toEqual([
      "agents",
      "board",
      "mention-thread",
      "mockups",
      "actions",
      "review",
      "side-thread",
      "usage",
      "summaries",
      "permissions",
      "collapse",
      "shortcuts",
    ]);
  });

  it("leaves out what can't work here", () => {
    expect(offeredHints({ project: true, threads: true })).toEqual(
      NEW_THREAD_HINTS,
    );
    const bare = ids(offeredHints({ project: false, threads: false }));
    expect(bare).not.toContain("board");
    expect(bare).not.toContain("mention-thread");
    expect(bare).toHaveLength(NEW_THREAD_HINTS.length - 2);
  });

  it("links only to settings that exist", () => {
    const keys = { enter: "", newLine: "", send: "" };
    const known = new Set([
      ...searchableSettings(keys).map((s) => s.row ?? s.title),
      ...THREAD_DEFAULT_ROLES.map((r) => r.title),
    ]);
    const linked = NEW_THREAD_HINTS.flatMap((h) =>
      h.link?.action.kind === "settings" ? (h.link.action.setting ?? []) : [],
    );
    expect(linked).not.toEqual([]);
    expect(linked.filter((title) => !known.has(title))).toEqual([]);
  });
});
