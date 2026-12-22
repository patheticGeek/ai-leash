import {
  searchableSettings,
  THREAD_DEFAULT_ROLES,
} from "@ai-leash/ui/settings";
import { describe, expect, it } from "vitest";
import { NEW_THREAD_HINTS, pickHint } from "./newThreadHints";

describe("newThreadHints", () => {
  it("leads with the five essentials and has unique ids", () => {
    expect(NEW_THREAD_HINTS.slice(0, 5).map((h) => h.id)).toEqual([
      "agents",
      "summaries",
      "collapse",
      "actions",
      "permissions",
    ]);
    const ids = NEW_THREAD_HINTS.map((h) => h.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("picks within range at both ends of the random scale", () => {
    expect(pickHint(() => 0)).toBe(NEW_THREAD_HINTS[0]);
    expect(pickHint(() => 0.9999)).toBe(
      NEW_THREAD_HINTS[NEW_THREAD_HINTS.length - 1],
    );
    expect(pickHint(() => 1)).toBe(
      NEW_THREAD_HINTS[NEW_THREAD_HINTS.length - 1],
    );
  });

  it("prefills only the actions hint", () => {
    const withPrefill = NEW_THREAD_HINTS.filter((h) => h.prefill);
    expect(withPrefill.map((h) => h.id)).toEqual(["actions"]);
    expect(withPrefill[0].prefill).toMatch(/ai-leash actions/);
  });

  it("links only to settings that exist", () => {
    const keys = { enter: "", newLine: "", send: "" };
    const known = new Set([
      ...searchableSettings(keys).map((s) => s.row ?? s.title),
      ...THREAD_DEFAULT_ROLES.map((r) => r.title),
    ]);
    const linked = NEW_THREAD_HINTS.flatMap((h) => h.setting ?? []);
    expect(linked.filter((title) => !known.has(title))).toEqual([]);
  });
});
