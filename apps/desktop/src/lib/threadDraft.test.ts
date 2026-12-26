import type { Attachment } from "@ai-leash/core/types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LS_KEYS } from "./localStorageKeys";
import {
  draftKeyForThread,
  dropDraft,
  loadDraft,
  newThreadDraftKey,
  type ReturnedDraft,
  returnDraft,
  saveDraft,
  saveReturnedDrafts,
  showDraft,
  threadDraftKey,
} from "./threadDraft";

const storage = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => storage.set(k, v),
  removeItem: (k: string) => storage.delete(k),
});
beforeEach(() => storage.clear());

describe("thread draft keys", () => {
  it("uses one stable key for an unsent new thread", () => {
    expect(newThreadDraftKey).toBe(LS_KEYS.newThreadDraft);
    expect(draftKeyForThread(null)).toBe(newThreadDraftKey);
    expect(draftKeyForThread("thread-1")).toBe(
      `${LS_KEYS.threadDraftPrefix}thread-1`,
    );
    expect(threadDraftKey("thread-1")).toBe(
      `${LS_KEYS.threadDraftPrefix}thread-1`,
    );
    expect(threadDraftKey("thread-1")).not.toBe(newThreadDraftKey);
  });
});

describe("what the host didn't take", () => {
  const a = threadDraftKey("a");
  const b = threadDraftKey("b");
  const file = (id: string): Attachment => ({
    id,
    kind: "file",
    name: id,
    mime: "text/plain",
    size: 1,
  });
  const refused = { text: "Fix it", attachments: [file("f1")] };
  // A message box that shows a draft: what it got back so far.
  const box = (key: string) => {
    const got: ReturnedDraft[] = [];
    return { got, hide: showDraft(key, (returned) => got.push(returned)) };
  };

  it("goes back into its box", () => {
    const shown = box(a);
    returnDraft(a, refused);
    expect(shown.got).toEqual([refused]);
    shown.hide();
  });

  it("waits for its own box, with its attachments, when another is shown", () => {
    box(a).hide();
    const [other, fresh] = [box(b), box(newThreadDraftKey)];
    returnDraft(a, refused);
    returnDraft(a, { text: "Earlier", attachments: [file("f2")] });
    // Once, in whichever box shows it next.
    const [back, later] = [box(a), box(a)];
    expect(back.got).toEqual([
      { text: "Earlier\n\nFix it", attachments: [file("f2"), file("f1")] },
    ]);
    for (const { got, hide } of [other, fresh, later]) {
      expect(got).toEqual([]);
      hide();
    }
  });

  it("is saved before what was typed since when the window closes", () => {
    saveDraft(a, "and this");
    returnDraft(a, refused);
    expect(loadDraft(a)).toBe("and this");
    saveReturnedDrafts();
    expect(loadDraft(a)).toBe("Fix it\n\nand this");
    const { got, hide } = box(a);
    expect(got).toEqual([]);
    hide();
  });

  it("goes with its thread", () => {
    saveDraft(a, "and this");
    returnDraft(a, refused);
    dropDraft("a");
    saveReturnedDrafts();
    expect(loadDraft(a)).toBe("");
  });
});
