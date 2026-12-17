import { type AgentDefaults, api, type Task } from "../../lib/tauriApi";

// Starts `task`'s chat (and worktree) with `agent` — what this dialog's
// Start does, and the task modals' Start / "Start it right away" with the
// task's saved settings. Resolves to the chat's id.
export function startTaskWith(
  task: Task,
  agent: AgentDefaults,
  follow = true,
): Promise<string> {
  return api.startTask(task.id, {
    backendId: agent.backendId ?? undefined,
    model: agent.model ?? undefined,
    effort: agent.thinking ?? null,
    agentMode: agent.agentMode ?? null,
    bypassPermissions: agent.permissionMode
      ? agent.permissionMode === "bypass"
      : undefined,
    engagedWithProject: follow,
  });
}
