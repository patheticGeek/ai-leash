import {
  searchableSettings,
  THREAD_DEFAULT_ROLES,
} from "@ai-leash/ui/settings";
import { describe, expect, it } from "vitest";
import {
  addPrefill,
  NEW_THREAD_HINTS,
  offeredHints,
  pickHint,
} from "./newThreadHints";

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

  it("picks within range at both ends of the random scale", () => {
    const last = NEW_THREAD_HINTS[NEW_THREAD_HINTS.length - 1];
    expect(pickHint(NEW_THREAD_HINTS, () => 0)).toBe(NEW_THREAD_HINTS[0]);
    expect(pickHint(NEW_THREAD_HINTS, () => 0.9999)).toBe(last);
    expect(pickHint(NEW_THREAD_HINTS, () => 1)).toBe(last);
  });

  it("weighs n hints n, n - 1, … 1", () => {
    const hints = NEW_THREAD_HINTS.slice(0, 4);
    // One draw in the middle of each of the 4 + 3 + 2 + 1 equal parts.
    const picks = Array.from({ length: 10 }, (_, i) =>
      pickHint(hints, () => (i + 0.5) / 10),
    );
    expect(hints.map((h) => picks.filter((p) => p === h).length)).toEqual([
      4, 3, 2, 1,
    ]);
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

  it("adds a prefill after what's typed, once", () => {
    expect(addPrefill("", "@thread:")).toBe("@thread:");
    expect(addPrefill("Continue from", "@thread:")).toBe(
      "Continue from @thread:",
    );
    expect(addPrefill("Continue from\n", "@thread:")).toBe(
      "Continue from\n@thread:",
    );
    expect(addPrefill("Continue from @thread:", "@thread:")).toBe(
      "Continue from @thread:",
    );
  });
});
