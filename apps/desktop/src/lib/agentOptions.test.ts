import type { Agent, BackendConfig } from "@ai-leash/core/types";
import { expect, it } from "vitest";
import { modelRows, optionKey, parseOptionKey } from "./agentOptions";

const agents: Agent[] = [
  { id: "a", name: "Claude", models: [{ value: "opus", name: "Opus" }] },
  { id: "b", name: "Ollama", models: [] },
  { id: "c", name: "Gone", models: [], unavailable: "Install it." },
];
const backends: BackendConfig[] = [
  { id: "a", label: "Claude", enabled: true, kind: "acp", launchCommand: "x" },
  {
    id: "b",
    label: "Ollama",
    enabled: true,
    kind: "ollama",
    host: "box:1",
    model: "",
  },
];
const rows = (hasDefaults?: boolean) =>
  modelRows(agents, backends, hasDefaults).map((row) => [
    row.section,
    row.label,
    row.subtitle,
  ]);

it("lists the models of each agent, or the agent and where it is", () => {
  expect(rows()).toEqual([
    ["Claude", "Opus", "ACP"],
    ["Ollama", "Ollama", "box:1"],
  ]);
  expect(rows(true)).toEqual([
    ["Claude", "Claude's default", "ACP"],
    ["Claude", "Opus", "ACP"],
    ["Ollama", "Ollama", "box:1"],
  ]);
  expect(modelRows(agents, backends)[0].key).toBe(optionKey("a", "opus"));
  expect(parseOptionKey(optionKey("b", null))).toEqual(["b", null]);
});
