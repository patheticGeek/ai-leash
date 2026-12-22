import { describe, expect, it } from "vitest";
import { newThreadDraftKey, threadDraftKey } from "../../../lib/threadDraft";
import { sentNewThread } from "./useThreadInput";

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
