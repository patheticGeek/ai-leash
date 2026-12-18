import { describe, expect, it } from "vitest";
import { describeTool, todoEntries } from "../src/tools.js";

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
