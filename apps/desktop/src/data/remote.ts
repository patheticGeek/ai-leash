import { useQuery } from "@tanstack/react-query";
import { queryClient } from "../lib/queryClient";
import { api } from "../lib/tauriApi";
import { useTauriEvent } from "../lib/useTauriEvent";
import { qk } from "./keys";

// Settings > Connectivity: the server phones connect to, and the phones. The
// backend says when any of it changes (a phone asked, paired, connected, left).
export function useRemoteStatus() {
  useTauriEvent("remote://changed", () => {
    void queryClient.invalidateQueries({ queryKey: qk.remoteStatus });
  });
  return useQuery({ queryKey: qk.remoteStatus, queryFn: api.getRemoteStatus })
    .data;
}
