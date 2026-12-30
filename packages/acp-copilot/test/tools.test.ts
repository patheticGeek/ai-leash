import { describe, expect, it } from "vitest";
import {
  describeTool,
  onlyTodoSql,
  sqlTodoEntries,
  todoEntries,
} from "../src/tools.js";

describe("a shell call's title", () => {
  const title = (args: unknown) =>
    describeTool({ toolCallId: "t", toolName: "bash", arguments: args }, "/w")
      .title;

  it("is the model's description, never the command", () => {
    expect(title({ command: "git status -sb", description: "Check git" })).toBe(
      "Check git",
    );
    expect(title({ command: "git status -sb" })).toBe("Shell");
  });
});

describe("describeTool", () => {
  it("names the file a `create` call writes", () => {
    expect(
      describeTool(
        {
          toolCallId: "c1",
          toolName: "create",
          toolTitle: "Creating file",
          arguments: { path: "/workspace/hello.txt", file_text: "hi" },
        },
        "/workspace",
      ),
    ).toEqual({
      title: "Create hello.txt",
      kind: "edit",
      locations: ["/workspace/hello.txt"],
    });
  });
});

describe("todoEntries", () => {
  it("reads a Markdown checklist, leaving other lines out", () => {
    expect(
      todoEntries(
        "## Tasks\n- [x] Read\n* [ ] Write tests  \n1. [X] Plan\nnotes here\n- not a task",
      ),
    ).toEqual([
      { content: "Read", status: "completed", priority: "medium" },
      { content: "Write tests", status: "pending", priority: "medium" },
      { content: "Plan", status: "completed", priority: "medium" },
    ]);
    expect(todoEntries("just text")).toEqual([]);
  });
});

describe("to-do sql", () => {
  it("recognises queries that only touch the to-do tables", () => {
    expect(onlyTodoSql("INSERT INTO todos (id) VALUES ('a')")).toBe(true);
    expect(
      onlyTodoSql(
        "UPDATE todos SET status = 'done' WHERE id = 'a'; INSERT INTO todo_deps VALUES ('a','b');",
      ),
    ).toBe(true);
    expect(
      onlyTodoSql("SELECT id, title FROM todos WHERE status = 'pending'"),
    ).toBe(true);
    expect(onlyTodoSql("SELECT * FROM notes")).toBe(false);
    expect(onlyTodoSql("UPDATE todos SET x=1; DROP TABLE notes")).toBe(false);
    expect(onlyTodoSql("INSERT INTO todosx VALUES (1)")).toBe(false);
    expect(onlyTodoSql(undefined)).toBe(false);
  });

  it("maps the table's free-text statuses", () => {
    expect(
      sqlTodoEntries([
        { id: "a", title: "A", status: "done" },
        { id: "b", title: "B", status: "In Progress" },
        { id: "c", title: "C", status: "blocked" },
        { id: "d", status: "skipped" },
        { title: " " },
      ]).map((e) => [e.content, e.status]),
    ).toEqual([
      ["A", "completed"],
      ["B", "in_progress"],
      ["C", "pending"],
      ["d", "cancelled"],
    ]);
  });
});
