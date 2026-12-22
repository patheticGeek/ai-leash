import type { ThreadSummary } from "@ai-leash/core/types";
import type { TaskThreadAgent } from "@ai-leash/ui/board";
import { PERMISSION_LEVEL_OPTIONS } from "@ai-leash/ui/composer";
import { useBackends } from "../../data/backends";
import { useAcpAgentCatalog } from "../../lib/acpCatalogQuery";

// What a started task's thread runs with, by name.
export function useThreadAgent(
  thread: ThreadSummary | undefined,
): TaskThreadAgent {
  const backends = useBackends();
  const catalog = useAcpAgentCatalog();
  const backend = backends.find((b) => b.id === thread?.backend);
  const acp = catalog.find((c) => c.id === backend?.id);
  const named = (
    value: string | null | undefined,
    options: { value: string; name: string }[] | undefined,
  ) => options?.find((o) => o.value === value)?.name ?? value;
  return {
    agent: backend?.label ?? thread?.backend,
    model: named(thread?.model, acp?.modelOptions?.options),
    effort: named(thread?.effort, acp?.effortOptions?.options),
    permission: thread?.agentMode
      ? named(thread.agentMode, acp?.modeOptions?.options)
      : (PERMISSION_LEVEL_OPTIONS.find(
          (o) => o.value === thread?.permissionMode,
        )?.label ?? "Ask first"),
  };
}
