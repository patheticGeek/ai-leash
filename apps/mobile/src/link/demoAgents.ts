// Who can answer in the demo, and what there is to mention. Made up, as all of
// the demo.

import type {
  AgentModels,
  Choice,
  ComposeOptions,
  ComposePick,
} from "@ai-leash/core/remote";

const choice = (value: string, name: string, description?: string): Choice => ({
  value,
  name,
  ...(description ? { description } : {}),
});

export const DEMO_AGENTS: AgentModels[] = [
  {
    id: "claude",
    name: "Claude Code",
    models: [
      choice("opus", "Opus", "For hard work"),
      choice("sonnet", "Sonnet", "For most work"),
      choice("haiku", "Haiku", "Quick answers"),
    ],
  },
  {
    id: "ollama",
    name: "Ollama",
    models: [
      choice("qwen3:30b", "qwen3:30b"),
      choice("gemma3:12b", "gemma3:12b"),
    ],
  },
];

const EFFORTS = [
  choice("low", "Low"),
  choice("medium", "Medium"),
  choice("high", "High"),
];

const MODES = [
  choice("default", "Always ask", "Asks before the first use of each tool"),
  choice("acceptEdits", "Accept edits", "Edits files without asking"),
  choice("plan", "Plan mode", "Reads and plans, but changes nothing"),
];

/** An agent as the computer has it: Claude Code has modes and commands of its
 * own, a model of Ollama's goes by the app's. */
export function demoOptions(pick: ComposePick): ComposeOptions {
  const agent = DEMO_AGENTS.find((a) => a.id === pick.agent) ?? DEMO_AGENTS[0];
  const model = pick.model ?? agent.models[0].value;
  const shared = {
    agent: { id: agent.id, name: agent.name },
    model,
    modelName: agent.models.find((m) => m.value === model)?.name,
  };
  if (agent.id === "ollama") {
    return {
      ...shared,
      permission: pick.permission ?? "ask_first",
      canRetry: true,
      canCompact: true,
    };
  }
  return {
    ...shared,
    isExternal: true,
    effort: { value: pick.effort ?? "medium", options: EFFORTS },
    mode: { value: pick.mode ?? "default", options: MODES },
    commands: [
      { name: "review", description: "Review the changes", hint: "[file]" },
      { name: "init", description: "Write an AGENTS.md for this project" },
    ],
  };
}

const DEMO_FILES: { path: string; isDir?: boolean }[] = [
  { path: "package.json" },
  { path: "scripts/build.ts" },
  { path: "scripts/photos.ts" },
  { path: "src/checkout", isDir: true },
  { path: "src/checkout/Item.tsx" },
  { path: "src/checkout/Summary.tsx" },
  { path: "src/feed.xml.ts" },
  { path: "src/gallery", isDir: true },
  { path: "src/gallery/Gallery.tsx" },
  { path: "src/gallery/search.ts" },
  { path: "src/upload/upload.test.ts" },
];

export function findDemoFiles(query: string) {
  const words = query.toLowerCase();
  return DEMO_FILES.filter((f) => f.path.toLowerCase().includes(words));
}
