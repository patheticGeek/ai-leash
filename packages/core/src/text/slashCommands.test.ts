import { describe, expect, it } from "vitest";
import { availableCommands, leadingCommand } from "./slashCommands.ts";

const agent = [
  { name: "acc-def", description: "", hint: null },
  { name: "plugin:run", description: "", hint: null },
  { name: "clear", description: "agent's own clear", hint: null },
];

describe("leadingCommand", () => {
  const commands = availableCommands(true, agent);

  it("finds a command the thread has, hyphens and colons included", () => {
    expect(leadingCommand("/compact", commands)).toBe("/compact");
    expect(leadingCommand("/acc-def some args", commands)).toBe("/acc-def");
    expect(leadingCommand("/plugin:run\nmore", commands)).toBe("/plugin:run");
  });

  it("ignores words that aren't commands, partial names and paths", () => {
    expect(leadingCommand("/home/me/notes", commands)).toBeNull();
    expect(leadingCommand("/comp", commands)).toBeNull();
    expect(leadingCommand("/compacted", commands)).toBeNull();
    expect(leadingCommand("run /compact", commands)).toBeNull();
  });

  it("offers /compact only where the backend can summarize", () => {
    expect(leadingCommand("/compact", availableCommands(false, []))).toBeNull();
  });

  it("lets a local command shadow the agent's of the same name", () => {
    expect(commands.filter((c) => c.name === "clear")).toHaveLength(1);
  });
});
