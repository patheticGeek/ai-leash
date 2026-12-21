import { describe, expect, it } from "vitest";
import { LS_KEYS } from "./localStorageKeys";
import {
  draftKeyForThread,
  newThreadDraftKey,
  threadDraftKey,
} from "./threadDraft";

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
