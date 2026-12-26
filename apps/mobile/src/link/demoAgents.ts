// Who can answer in the demo, and what there is to mention. Made up, as all of
// the demo.

import type {
  Agent,
  Choice,
  ComposerOptions,
  MentionableFile,
  ThreadPick,
} from "@ai-leash/core/types";

const choice = (value: string, name: string, description?: string): Choice => ({
  value,
  name,
  ...(description ? { description } : {}),
});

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

export const DEMO_AGENTS: Agent[] = [
  {
    id: "claude",
    name: "Claude Code",
    isExternal: true,
    models: [
      choice("opus", "Opus", "For hard work"),
      choice("sonnet", "Sonnet", "For most work"),
      choice("haiku", "Haiku", "Quick answers"),
    ],
    defaultModel: "opus",
    effort: { value: "medium", options: EFFORTS },
    mode: { value: "default", options: MODES },
  },
  {
    id: "ollama",
    name: "Ollama",
    models: [
      choice("qwen3:30b", "qwen3:30b"),
      choice("gemma3:12b", "gemma3:12b"),
    ],
    defaultModel: "qwen3:30b",
  },
];

/** Its first agent answers when none is picked. Claude Code has modes and
 * commands of its own, a model of Ollama's goes by the app's. */
export function demoOptions(pick: ThreadPick): ComposerOptions {
  const agent = DEMO_AGENTS.find((a) => a.id === pick.agent) ?? DEMO_AGENTS[0];
  const { id, name, isExternal, models, effort, mode } = agent;
  const model = pick.model ?? agent.defaultModel;
  const shared = {
    agent: { id, name, isExternal },
    model,
    modelName: models.find((m) => m.value === model)?.name,
  };
  if (!effort || !mode) {
    return {
      ...shared,
      permission: pick.permission ?? "ask_first",
      commands: [],
      canRetry: true,
      canCompact: true,
    };
  }
  return {
    ...shared,
    effort: { ...effort, value: pick.effort ?? effort.value },
    mode: { ...mode, value: pick.mode ?? mode.value },
    commands: [
      { name: "review", description: "Review the changes", hint: "[file]" },
      { name: "init", description: "Write an AGENTS.md for this project" },
    ],
  };
}

export const DEMO_FILES: MentionableFile[] = [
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
