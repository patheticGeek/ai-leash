import { describe, expect, it } from "vitest";
import { chatDraftKey, newThreadDraftKey } from "../../../lib/chatDraft";
import { sentNewThread } from "./useChatInput";

describe("sentNewThread", () => {
  it("is a new thread becoming a conversation with the box emptied", () => {
    expect(sentNewThread(newThreadDraftKey, chatDraftKey("c1"), "")).toBe(true);
  });

  it("keeps the draft when the box still has text or nothing moved", () => {
    expect(sentNewThread(newThreadDraftKey, chatDraftKey("c1"), "hi")).toBe(
      false,
    );
    expect(sentNewThread(newThreadDraftKey, newThreadDraftKey, "")).toBe(false);
    expect(sentNewThread(chatDraftKey("c1"), chatDraftKey("c2"), "")).toBe(
      false,
    );
  });
});
