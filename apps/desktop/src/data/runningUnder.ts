import { useQuery } from "@tanstack/react-query";
import { runningSummary } from "../features/running/runningItems";
import { api, type RunningUnder } from "../lib/tauriApi";
import { qk } from "./keys";

const NONE: Record<string, RunningUnder> = {};

// What runs under every chat that has something running: its sub-agents and
// the background commands it or they started (`list_running_under_chats`),
// one query for the whole sidebar. The sub-agent and background-terminal
// listeners (`useSubAgentsListener`, `useBgTerminalsListener`) refetch it
// on the same events that refetch a chat's own lists, so nothing polls.
function useRunningUnderChats(): Record<string, RunningUnder> {
  return (
    useQuery({
      queryKey: qk.runningUnderChats,
      queryFn: () => api.listRunningUnderChats(),
    }).data ?? NONE
  );
}

// "2 sub-agents and 1 background command running" under `chatId`, or "" when
// nothing runs there: the sidebar's sign that a chat whose own turn is over
// is still working.
export function useRunningUnder(chatId: string | undefined): string {
  const all = useRunningUnderChats();
  const counts = chatId ? all[chatId] : undefined;
  if (!counts) return "";
  return runningSummary({
    subAgents: counts.subAgents,
    commands: counts.commands,
    limited: 0,
  });
}
