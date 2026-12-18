import { describe, expect, it } from "vitest";
import { TaskList } from "../src/todos.js";

describe("TaskList", () => {
  it("takes TaskList's result as the whole list", () => {
    const l = new TaskList();
    l.apply({
      name: "TaskCreate",
      input: { subject: "Old" },
      text: "Task #9 created successfully: Old",
    });
    const changed = l.apply({
      name: "TaskList",
      input: {},
      text: "",
      structured: {
        tasks: [
          { id: "1", subject: "A", status: "completed", blockedBy: [] },
          { id: "2", subject: "B", status: "pending", blockedBy: [] },
        ],
      },
    });
    expect(changed).toBe(true);
    expect(l.entries().map((e) => [e.content, e.status])).toEqual([
      ["A", "completed"],
      ["B", "pending"],
    ]);
  });

  it("ignores a failed or unknown update and TaskGet", () => {
    const l = new TaskList();
    expect(
      l.apply({
        name: "TaskUpdate",
        input: { taskId: "1", status: "completed" },
        text: "",
      }),
    ).toBe(false);
    expect(l.apply({ name: "TaskGet", input: { taskId: "1" }, text: "" })).toBe(
      false,
    );
    expect(l.entries()).toEqual([]);
  });
});
