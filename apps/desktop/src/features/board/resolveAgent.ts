import type { AgentDefaults, TaskAgentSettings } from "../../lib/tauriApi";

export function resolveAgent(task: TaskAgentSettings): AgentDefaults {
  return {
    backendId: task.modelBackendId ?? null,
    model: task.model ?? null,
    thinking: task.thinking ?? null,
    agentMode: task.agentMode ?? null,
    permissionMode: task.permissionMode ?? null,
  };
}
