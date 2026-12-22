import type { AgentDefaults, TaskAgentSettings } from "@ai-leash/core/types";

export function resolveAgent(task: TaskAgentSettings): AgentDefaults {
  return {
    backendId: task.modelBackendId ?? null,
    model: task.model ?? null,
    effort: task.effort ?? null,
    agentMode: task.agentMode ?? null,
    permissionMode: task.permissionMode ?? null,
  };
}
