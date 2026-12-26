import type { Thread } from "@ai-leash/core/types";
import type { TaskThreadAgent } from "@ai-leash/ui/board";
import { PERMISSION_LEVEL_OPTIONS } from "@ai-leash/ui/composer";
import { useBackends } from "../../data/backends";
import { useAcpAgentCatalog } from "../../lib/acpCatalogQuery";
import { levelOf } from "../../store";

// What a started task's thread runs with, by name.
export function useThreadAgent(thread: Thread | undefined): TaskThreadAgent {
  const backends = useBackends();
  const catalog = useAcpAgentCatalog();
  const { agent, model, effort, mode, permission } = thread?.pick ?? {};
  const backend = backends.find((b) => b.id === agent);
  const acp = catalog.find((c) => c.id === backend?.id);
  const named = (
    value: string | null | undefined,
    options: { value: string; name: string }[] | undefined,
  ) => options?.find((o) => o.value === value)?.name ?? value;
  return {
    agent: backend?.label ?? agent,
    model: named(model, acp?.modelOptions?.options),
    effort: named(effort, acp?.effortOptions?.options),
    permission: mode
      ? named(mode, acp?.modeOptions?.options)
      : (PERMISSION_LEVEL_OPTIONS.find((o) => o.value === levelOf(permission))
          ?.label ?? "Ask first"),
  };
}
