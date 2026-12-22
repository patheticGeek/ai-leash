import type { AgentDefaults, Task } from "@ai-leash/core/types";
import { api } from "../../lib/tauriApi";

// Starts `task`'s thread (and worktree) with `agent` — what this dialog's
// Start does, and the task modals' Start / "Start it right away" with the
// task's saved settings. Resolves to the thread's id.
export function startTaskWith(
  task: Task,
  agent: AgentDefaults,
): Promise<string> {
  return api.startTask(task.id, {
    backendId: agent.backendId ?? undefined,
    model: agent.model ?? undefined,
    effort: agent.effort ?? null,
    agentMode: agent.agentMode ?? null,
    permissionLevel: agent.permissionMode ?? undefined,
  });
}
