import type { RunningUnder } from "@ai-leash/core/types";
import { useQuery } from "@tanstack/react-query";
import { runningSummary } from "../features/running/runningItems";
import { api } from "../lib/tauriApi";
import { qk } from "./keys";

const NONE: Record<string, RunningUnder> = {};

// What runs under every thread that has something running: its sub-agents and
// the background terminals it or they started (`list_running_under_threads`),
// one query for the whole nav panel. The sub-agent and background-terminal
// listeners (`useSubAgentsListener`, `useBgTerminalsListener`) refetch it
// on the same events that refetch a thread's own lists, so nothing polls.
function useRunningUnderThreads(): Record<string, RunningUnder> {
  return (
    useQuery({
      queryKey: qk.runningUnderThreads,
      queryFn: () => api.listRunningUnderThreads(),
    }).data ?? NONE
  );
}

// "2 sub-agents and 1 background terminal running" under `threadId`, or "" when
// nothing runs there: the nav panel's sign that a thread whose own turn is over
// is still working.
export function useRunningUnder(threadId: string | undefined): string {
  const all = useRunningUnderThreads();
  const counts = threadId ? all[threadId] : undefined;
  if (!counts) return "";
  return runningSummary({
    subAgents: counts.subAgents,
    commands: counts.commands,
    limited: 0,
  });
}
