// What Settings > Agents says of its list, for the desktop's panel and the
// phone's screens alike.

import type { IconType } from "@astryxdesign/core/Icon";
import { Cloud, Server, SquareTerminal } from "lucide-react";
import type { AddKind } from "./AgentSetup";

export const AGENT_KINDS: Record<
  AddKind,
  { icon: IconType; label: string; hint: string }
> = {
  acp: {
    icon: SquareTerminal,
    label: "ACP agent",
    hint: "An external agent over the Agent Client Protocol",
  },
  ollama: {
    icon: Server,
    label: "Ollama",
    hint: "A local or remote Ollama server",
  },
  openai_compatible: {
    icon: Cloud,
    label: "OpenAI-compatible API",
    hint: "Any chat-completions-compatible endpoint",
  },
};

export const AGENTS_NOTE =
  "Each thread remembers its own agent once you pick one from the thread bar. A turned-off agent stays saved but is hidden from the thread bar and no longer checked in the background.";

/** The cards the agents are listed in, without those that would be empty. */
export function groupAgents<T extends { kind: string }>(
  agents: readonly T[],
  isBuiltin: (agent: T) => boolean,
): { title: string; agents: T[] }[] {
  const isLater = (agent: T) => Number(agent.kind !== "ollama");
  return [
    { title: "Built-in agents", agents: agents.filter(isBuiltin) },
    {
      title: "External agents (ACP)",
      agents: agents.filter((a) => a.kind === "acp" && !isBuiltin(a)),
    },
    {
      title: "Native agents",
      // Ollama connections first, then OpenAI-compatible APIs.
      agents: agents
        .filter((a) => a.kind !== "acp")
        .sort((a, b) => isLater(a) - isLater(b)),
    },
  ].filter((group) => group.agents.length > 0);
}
