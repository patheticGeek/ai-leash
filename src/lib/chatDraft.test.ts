import { describe, expect, it } from "vitest";
import {
  chatDraftKey,
  chatDraftKeyForSession,
  newThreadDraftKey,
} from "./chatDraft";
import { LS_KEYS } from "./localStorageKeys";

describe("chat draft keys", () => {
  it("uses one stable key for an unsent new thread", () => {
    expect(newThreadDraftKey).toBe(LS_KEYS.newThreadDraft);
    expect(chatDraftKeyForSession(null)).toBe(newThreadDraftKey);
    expect(chatDraftKeyForSession("conversation-1")).toBe(
      `${LS_KEYS.chatDraftPrefix}conversation-1`,
    );
    expect(chatDraftKey("conversation-1")).toBe(
      `${LS_KEYS.chatDraftPrefix}conversation-1`,
    );
    expect(chatDraftKey("conversation-1")).not.toBe(newThreadDraftKey);
  });
});
