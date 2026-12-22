import type { BackendConfig } from "../types/index.ts";

/**
 * Whether `config` can answer a thread: turned on, and (a built-in agent)
 * installed on this computer. What the thread bar, pickers and defaults offer.
 */
export function isUsable(config: BackendConfig): boolean {
  return config.enabled && !config.unavailable;
}

/** A built-in agent's two ways to run: AI Leash's adapter, or the vendor's
 * own ACP server (its launch command, and what to call it). */
export interface BuiltinAgentInfo {
  id: string;
  adapter: string;
  adapterName: string;
  optOut: string;
  optOutName: string;
}
