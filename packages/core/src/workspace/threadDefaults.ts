// The model, effort and permission a kind of thread starts with (Settings >
// Agents): what can be picked, what a pick changes and what's said of it.

import type { Agent, ThreadPick, ThreadPickPatch } from "../types/index.ts";

export type ThreadDefaultKind =
  | "sideThreads"
  | "projectThreads"
  | "taskThreads";

/** Who answers such a thread is the one picked, else the default agent: the
 * effort levels and modes there are to pick are that one's. */
export function threadDefaultOffers(
  pick: ThreadPick,
  agents: readonly Agent[],
  defaultAgent: string | undefined,
) {
  const answers = agents.find((a) => a.id === (pick.agent ?? defaultAgent));
  return {
    // The app's own agent isn't given one by its settings.
    effort: answers?.isExternal ? answers.effort?.options : undefined,
    // None: AI Leash's own permission levels.
    modes: answers?.mode?.options,
  };
}

/** What the picked model is called. */
export function threadDefaultModelName(
  pick: ThreadPick,
  agents: readonly Agent[],
  defaultName: string | undefined,
): string {
  const agent = agents.find((a) => a.id === pick.agent && !a.unavailable);
  if (!agent) return `${defaultName ?? "Agent"}'s default`;
  const model = agent.models.find((m) => m.value === pick.model);
  if (model) return model.name;
  return agent.models.length > 0 ? `${agent.name}'s default` : agent.name;
}

/** The change for picking a model, or with no agent the default one. */
export function pickThreadModel(
  pick: ThreadPick,
  agent: string | null,
  model: string | null,
): ThreadPickPatch {
  if (agent === null) {
    return { agent: null, model: null, effort: null, mode: null };
  }
  // Another agent's effort level and mode don't carry over.
  const others = agent === pick.agent ? {} : { effort: null, mode: null };
  return { agent, model, ...others };
}

// Where a thread's agent and model come from while the default is picked.
const FALLBACK_NOTE: Record<ThreadDefaultKind, string> = {
  sideThreads: "Uses the default agent, with its own default model.",
  projectThreads:
    "Uses the default agent, with its last-used or own default model.",
  taskThreads: "Task overrides win; otherwise uses the default agent.",
};

export function threadDefaultNote(
  kind: ThreadDefaultKind,
  { agent, model }: ThreadPick,
): string | undefined {
  if (!agent) return FALLBACK_NOTE[kind];
  return model
    ? undefined
    : "No model picked: uses this agent's own default model.";
}
