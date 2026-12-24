import { describe, expect, it } from "vitest";
import {
  availableCommands,
  leadingCommand,
  localCommandIn,
  localCommandsFor,
  shellCommandIn,
} from "./slashCommands.ts";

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

it("runs one of its own commands only when it's alone", () => {
  const own = localCommandsFor(false);
  expect(localCommandIn(" /clear ", own)).toBe("clear");
  expect(localCommandIn("/clear the table", own)).toBeNull();
  expect(localCommandIn("/compact", own)).toBeNull();
  expect(localCommandIn("/compact", localCommandsFor(true))).toBe("compact");
});

it("reads what goes to the shell, but for an escaped one", () => {
  expect(shellCommandIn("!git status\n")).toBe("git status");
  expect(shellCommandIn("!for i in 1 2\ndo echo $i; done")).toContain("done");
  expect(shellCommandIn(" !important")).toBeNull();
  expect(shellCommandIn("! no")).toBeNull();
  expect(shellCommandIn("!")).toBeNull();
  expect(shellCommandIn("wow!")).toBeNull();
});
