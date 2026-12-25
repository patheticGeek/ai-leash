import type { AgentDefaults, Task } from "@ai-leash/core/types";
import { host } from "../../lib/hostApi";

// Starts `task`'s thread (and worktree) with `agent` — what this dialog's
// Start does, and the task modals' Start / "Start it right away" with the
// task's saved settings. Resolves to the thread's id.
export function startTaskWith(
  task: Task,
  agent: AgentDefaults,
): Promise<string> {
  return host.board.startTask(task.id, agent);
}
