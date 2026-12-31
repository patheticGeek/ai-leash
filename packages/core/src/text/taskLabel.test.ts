import { describe, expect, it } from "vitest";
import { fuzzyScore } from "./fuzzyMatch.ts";
import {
  linkProblem,
  pullRequestLabel,
  taskLabel,
  taskSearchText,
} from "./taskLabel.ts";

describe("taskLabel", () => {
  it("writes a task number as Task N", () => {
    expect(taskLabel({ number: 12 })).toBe("Task 12");
    expect(taskLabel({ number: 121 })).toBe("Task 121");
  });

  it("calls a task by its own ID, which its number still finds", () => {
    const task = { number: 12, label: "ENG-482" };
    expect(taskLabel(task)).toBe("ENG-482");
    for (const q of ["eng-482", "Task 12", "task12"]) {
      expect(fuzzyScore(q, [taskSearchText(task)]), q).not.toBeNull();
    }
  });

  it("calls a pull request by the number in its address", () => {
    const of = (path: string) => pullRequestLabel(`https://a.dev/o/r${path}`);
    expect(of("/pull/7")).toBe("PR #7");
    expect(of("/pull/12/files#top")).toBe("PR #12");
    expect(of("/-/merge_requests/34?x=1")).toBe("PR #34");
    expect(of("/pull/12abc")).toBe("PR");
    expect(of("/review/7")).toBe("PR");
  });

  it("takes only web addresses as links", () => {
    for (const url of ["", " https://a.dev/ENG-482 ", "HTTP://localhost:80"]) {
      expect(linkProblem(url), url).toBeUndefined();
    }
    for (const url of ["ENG-482", "https://", "javascript:alert(1)", "a b"]) {
      expect(linkProblem(url), url).toBeDefined();
    }
  });

  it("is found in the palette however the number is typed", () => {
    const row = ["Ship it", "ai-leash", taskSearchText({ number: 12 })];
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
