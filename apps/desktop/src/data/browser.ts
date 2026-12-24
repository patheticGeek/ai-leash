import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/tauriApi";
import { qk } from "./keys";

/** Whether this build has the browser tab (Linux only for now); undefined
 * until Rust has said. */
export function useBrowserSupported(): boolean | undefined {
  return useQuery({
    queryKey: qk.browserSupported,
    queryFn: api.browserSupported,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
  }).data;
}
