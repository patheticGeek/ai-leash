import type { BgTerminalSummary } from "@ai-leash/core/types";
import { useQuery } from "@tanstack/react-query";
import { queryClient } from "../lib/queryClient";
import { api } from "../lib/tauriApi";
import { useTauriEvent } from "../lib/useTauriEvent";
import { qk } from "./keys";

const NONE: BgTerminalSummary[] = [];

// The background terminals agents started in `ownerId`'s thread (its
// sub-agents' too), newest first — the running banner above the
// composer and each terminal's output tab read this. Kept live by
// `useBgTerminalsListener` (mounted once in `App.tsx`).
export function useBgTerminalsQuery(ownerId: string | null) {
  const query = useQuery({
    queryKey: qk.bgTerminals(ownerId ?? ""),
    queryFn: () => api.listBgTerminals(ownerId ?? ""),
    enabled: !!ownerId,
  });
  return {
    terminals: query.data ?? NONE,
    isLoading: !!ownerId && query.isPending,
    error: query.error,
    refetch: query.refetch,
  };
}

// What the UI calls a background terminal: the short title the agent gave
// it, else its command.
export function bgTerminalName(t: BgTerminalSummary): string {
  return t.title ?? t.command;
}

export function useBgTerminals(ownerId: string | null): BgTerminalSummary[] {
  return useBgTerminalsQuery(ownerId).terminals;
}

// `bg-terminal://changed` names the owner whose list changed (a terminal
// started, ended, was stopped or removed); clearing or deleting a thread ends
// and forgets its terminals.
export function useBgTerminalsListener() {
  useTauriEvent<{ ownerId: string; threadId: string; terminalId: string }>(
    "bg-terminal://changed",
    (payload) => {
      void queryClient.invalidateQueries({
        queryKey: qk.bgTerminals(payload.ownerId),
      });
      void queryClient.invalidateQueries({ queryKey: qk.runningUnderThreads });
    },
  );
  useTauriEvent<{ threadId: string; reason: string }>(
    "thread://changed",
    (payload) => {
      if (payload.reason !== "cleared" && payload.reason !== "deleted") return;
      void queryClient.invalidateQueries({
        queryKey: qk.bgTerminals(payload.threadId),
      });
    },
  );
}
