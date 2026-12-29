import { expect, it } from "vitest";
import { threadTasksText, threadTitle } from "./threadTitle.ts";

it("names a thread by its title alone", () => {
  expect(threadTitle({ title: "Fix app colours" })).toBe("Fix app colours");
  expect(threadTitle({ title: null })).toBe("New thread");
});

it("has every task of a thread to search by", () => {
  const linkedTasks = [
    { id: "a", number: 12, title: "One" },
    { id: "b", number: 13, label: "ENG-482", title: "Two" },
  ];
  const text = threadTasksText({ linkedTasks, taskNumber: 12 });
  expect(text).toContain("Task 12");
  expect(text).toContain("ENG-482");
  expect(threadTasksText({ taskNumber: 7 })).toContain("Task 7");
  expect(threadTasksText({})).toBeUndefined();
});
