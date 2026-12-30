import { createHostClient } from "@ai-leash/core/host";
import type {
  HostLocalMethods,
  HostLocalTopics,
} from "@ai-leash/core/host-local";
import type { HostMethods, HostTopics } from "@ai-leash/core/types";
import { createWindowTransport } from "./hostTransport";

// The host API (`crates/protocol/src/registry.rs`): everything the phone has
// too, and the window's own. What only the shell can do is in `tauriApi.ts`.
export const host = createHostClient<
  HostMethods & HostLocalMethods,
  HostTopics & HostLocalTopics
>(createWindowTransport());
