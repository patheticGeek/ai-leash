import { afterEach, describe, expect, it, vi } from "vitest";
import { newThreadDraftKey, threadDraftKey } from "../../../lib/threadDraft";
import {
  holdThreadDraft,
  loadThreadDraft,
  saveThreadDraft,
  sentNewThread,
} from "./useThreadInput";

describe("loadThreadDraft", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("has what was typed since the last save, then the saved text", () => {
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => stored.get(k) ?? null,
      setItem: (k: string, v: string) => stored.set(k, v),
      removeItem: (k: string) => stored.delete(k),
    });
    const key = threadDraftKey("c1");
    saveThreadDraft({ key, value: "hello" });
    holdThreadDraft({ key, value: "hello world" });
    expect(loadThreadDraft(key)).toBe("hello world");
    // Emptied (sent) but not saved yet: the old text must not come back.
    holdThreadDraft({ key, value: "" });
    expect(loadThreadDraft(key)).toBe("");
    saveThreadDraft({ key, value: "again" });
    expect(loadThreadDraft(key)).toBe("again");
  });
});

describe("sentNewThread", () => {
  it("is a new thread becoming a thread with the box emptied", () => {
    expect(sentNewThread(newThreadDraftKey, threadDraftKey("c1"), "")).toBe(
      true,
    );
  });

  it("keeps the draft when the box still has text or nothing moved", () => {
    expect(sentNewThread(newThreadDraftKey, threadDraftKey("c1"), "hi")).toBe(
      false,
    );
    expect(sentNewThread(newThreadDraftKey, newThreadDraftKey, "")).toBe(false);
    expect(sentNewThread(threadDraftKey("c1"), threadDraftKey("c2"), "")).toBe(
      false,
    );
  });
});
