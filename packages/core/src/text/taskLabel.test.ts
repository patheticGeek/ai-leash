import { describe, expect, it } from "vitest";
import { fuzzyScore } from "./fuzzyMatch.ts";
import { taskLabel, taskSearchText } from "./taskLabel.ts";

describe("taskLabel", () => {
  it("writes a task number as Task N", () => {
    expect(taskLabel(12)).toBe("Task 12");
    expect(taskLabel(121)).toBe("Task 121");
  });

  it("is found in the palette however the number is typed", () => {
    const row = [`${taskLabel(12)} · Ship it`, "ai-leash", taskSearchText(12)];
    for (const q of [
      "Task 12",
      "task 12",
      "task12",
      "task-12",
      "TASK12",
      "#12",
      "12",
    ]) {
      expect(fuzzyScore(q, row), q).not.toBeNull();
    }
  });
});
