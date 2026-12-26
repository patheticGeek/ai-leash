import type { Thread } from "@ai-leash/core/types";
import type { TaskThreadAgent } from "@ai-leash/ui/board";
import { PERMISSION_LEVEL_OPTIONS } from "@ai-leash/ui/composer";
import { useAgents } from "../../data/agents";
import { useBackends } from "../../data/backends";
import { levelOf } from "../../store";

// What a started task's thread runs with, by name.
export function useThreadAgent(thread: Thread | undefined): TaskThreadAgent {
  const backends = useBackends();
  const agents = useAgents();
  const { agent, model, effort, mode, permission } = thread?.pick ?? {};
  const backend = backends.find((b) => b.id === agent);
  const offered = agents.find((a) => a.id === agent);
  const named = (
    value: string | null | undefined,
    options: { value: string; name: string }[] | undefined,
  ) => options?.find((o) => o.value === value)?.name ?? value;
  return {
    agent: backend?.label ?? agent,
    model: named(model, offered?.models),
    effort: named(effort, offered?.effort?.options),
    permission: mode
      ? named(mode, offered?.mode?.options)
      : (PERMISSION_LEVEL_OPTIONS.find((o) => o.value === levelOf(permission))
          ?.label ?? "Ask first"),
  };
}
