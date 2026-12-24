import type { ElicitationRequestPayload } from "@ai-leash/core/types";
import { expect, it } from "vitest";
import {
  elicitationForThread,
  elicitationsForThread,
} from "./elicitationSlice";

const question = (
  id: string,
  threadId: string,
  ownerThreadId?: string,
): ElicitationRequestPayload => ({
  id,
  threadId,
  ownerThreadId,
  message: "Go on?",
  schema: { type: "object", properties: {} },
});

const pending = (...questions: ElicitationRequestPayload[]) =>
  Object.fromEntries(questions.map((q) => [q.id, q]));

// A sub-agent has no composer of its own, and isn't in the nav panel.
it("asks a sub-agent's question in the thread it works for", () => {
  const asked = pending(question("a", "sub", "main"));
  expect(elicitationForThread(asked, "main")?.id).toBe("a");
  expect(elicitationForThread(asked, "other")).toBeNull();
});

it("goes through a thread's own questions first", () => {
  const asked = pending(
    question("a", "sub", "main"),
    question("b", "main"),
    question("c", "other"),
    question("d", "main"),
  );
  const ids = elicitationsForThread(asked, "main").map((q) => q.id);
  expect(ids).toEqual(["b", "d", "a"]);
  expect(elicitationForThread(asked, "main")?.id).toBe("b");
});
