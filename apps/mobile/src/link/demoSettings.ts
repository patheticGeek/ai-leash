// The demo computer's own settings: its agents and what Settings has of its
// preferences. Made up, as all of the demo.

import type {
  HostPreferences,
  ListedAgent,
  ThreadPickPatch,
} from "@ai-leash/core/types";
import { DEFAULT_WATCHER_EXCLUDE } from "@ai-leash/core/workspace";
import { DEMO_AGENTS } from "./demoAgents";
import { type DemoPart, notFound } from "./demoPart";
import { withPick } from "./demoWriting";

const SET_UP: ListedAgent[] = [
  { id: "claude", name: "Claude Code", kind: "acp", isBuiltin: true },
  { id: "codex", name: "Codex", kind: "acp", isTurnedOff: true },
  { id: "ollama", name: "Ollama", kind: "ollama" },
];

const ROLES = ["sideThreads", "projectThreads", "taskThreads"] as const;

const first = (): HostPreferences => ({
  sideThreads: {},
  projectThreads: {},
  taskThreads: {},
  pickedWorktrees: "ask",
  ideCommand: "code",
  watcherExclude: [...DEFAULT_WATCHER_EXCLUDE],
  sends: { finished: true, failed: true, usageLimit: true, prompts: true },
});

export function settings(): DemoPart {
  let preferences = first();
  let defaultAgent = DEMO_AGENTS[0].id;

  function listed(id: string) {
    const agent = SET_UP.find((a) => a.id === id);
    if (!agent) throw notFound("This agent was deleted.");
    return agent;
  }

  return {
    methods: {
      "agents.check_installed": () => ({}),
      "agents.set_default": ({ agent }) => {
        defaultAgent = listed(agent).id;
        return {};
      },
      "agents.check": ({ agent }) => ({
        isOk: true,
        message:
          listed(agent).kind === "ollama"
            ? "Ollama answers."
            : "The command was found.",
      }),
      "preferences.update": (patch) => {
        const next = { ...preferences };
        for (const role of ROLES) {
          const pick: ThreadPickPatch | undefined = patch[role];
          if (pick) next[role] = withPick(next[role], pick);
        }
        const { autoResumeOnLimit, ideCommand, watcherExclude } = patch;
        if (autoResumeOnLimit !== undefined) {
          next.autoResumeOnLimit = autoResumeOnLimit;
        }
        if (patch.pickedWorktrees) {
          next.pickedWorktrees = patch.pickedWorktrees;
        }
        if (ideCommand !== undefined) next.ideCommand = ideCommand;
        if (watcherExclude) next.watcherExclude = watcherExclude;
        preferences = next;
        return {};
      },
    },
    topics: {
      agents: {
        state: () => ({ agents: DEMO_AGENTS, defaultAgent, setUp: SET_UP }),
        changes: (list) => [{ type: "changed", list }],
      },
      preferences: {
        state: () => preferences,
        changes: (now) => [{ type: "changed", preferences: now }],
      },
    },
    forget: () => {
      preferences = first();
      defaultAgent = DEMO_AGENTS[0].id;
    },
  };
}
