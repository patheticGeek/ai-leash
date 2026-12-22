import type { AcpSessionOptions } from "@ai-leash/core/types";
import { useQuery } from "@tanstack/react-query";
import { queryClient } from "../lib/queryClient";
import { api } from "../lib/tauriApi";
import { useTauriEvent } from "../lib/useTauriEvent";
import { qk } from "./keys";

// What `threadId`'s live ACP connection offers (model and effort options,
// slash commands), or null before the first fetch. Rust owns this — the
// `AcpSession` entry in `acp_sessions` — so a thread panel that mounts after
// the connection came up just reads it; `useAcpSessionOptionsListener`
// keeps it current. Always null with no session (a still-unsent new
// thread, which never connects).
export function useAcpSessionOptions(
  threadId: string | null,
): AcpSessionOptions | null {
  const { data } = useQuery({
    queryKey: qk.acpSessionOptions(threadId ?? ""),
    queryFn: () => api.getAcpSessionOptions(threadId ?? ""),
    enabled: !!threadId,
  });
  return data ?? null;
}

// Optimistic update for a pick sent to the agent, shown before the agent
// confirms it (its confirmation replaces this via the event).
export function patchAcpSessionOptions(
  threadId: string,
  updater: (prev: AcpSessionOptions) => AcpSessionOptions,
): void {
  queryClient.setQueryData<AcpSessionOptions>(
    qk.acpSessionOptions(threadId),
    (old) => (old ? updater(old) : old),
  );
}

// The event carries the whole snapshot, so it replaces the cached one
// outright. Mounted once in `App.tsx`.
export function useAcpSessionOptionsListener() {
  useTauriEvent<AcpSessionOptions>("acp://session-options", (payload) => {
    queryClient.setQueryData(qk.acpSessionOptions(payload.threadId), payload);
  });
}
