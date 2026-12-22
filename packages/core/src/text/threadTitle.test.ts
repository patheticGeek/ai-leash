import { expect, test } from "vitest";
import { threadLabel, threadTitle } from "./threadTitle.ts";

test("a task thread's row has its title only, its label the task too", () => {
  const thread = { title: "Fix app colours", taskNumber: 42 };
  expect(threadTitle(thread)).toBe("Fix app colours");
  expect(threadLabel(thread)).toBe("Task 42 · Fix app colours");
  expect(threadLabel({ title: null, taskNumber: null })).toBe("New thread");
});
