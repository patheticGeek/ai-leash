import { describe, expect, it } from "vitest";
import { describeTool } from "../src/tools.js";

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
