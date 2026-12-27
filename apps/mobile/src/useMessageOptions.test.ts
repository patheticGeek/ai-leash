import { expect, it } from "vitest";
import { changeFor } from "./useMessageOptions";

it("names the agent a pick is for, unless the thread does", () => {
  expect(changeFor({ effort: "high" }, "claude", true)).toEqual({
    effort: "high",
  });
  expect(changeFor({ effort: "high" }, "claude", false)).toEqual({
    agent: "claude",
    effort: "high",
  });
  // Every agent has the same permissions.
  expect(changeFor({ permission: "full_access" }, "ollama", false)).toEqual({
    permission: "full_access",
  });
});

it("lets another agent start from its own", () => {
  const next = { agent: "codex", effort: null, mode: null };
  expect(changeFor({ agent: "codex" }, "claude", true)).toEqual({
    ...next,
    model: null,
  });
  expect(changeFor({ agent: "codex", model: "o5" }, "claude", true)).toEqual({
    ...next,
    model: "o5",
  });
});
