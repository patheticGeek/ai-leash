// How the agents are set up (Settings > Agents), for the views that show it.
// Only the desktop's own window gets it from the host
// (`@ai-leash/core/host-local`). What an agent offers is `Agent`.
export type {
  AgentConfig,
  AgentProgram,
  AgentSettings,
  NativeSettings,
} from "./generated/hostLocal.ts";
