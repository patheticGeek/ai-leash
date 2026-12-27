import type { BrowserProgram } from "@ai-leash/core/types";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/tauriApi";
import { qk } from "./keys";
import { usePreference } from "./preferences";

/** The browser that the browser tab's pages open in; null when there's none on
 * this computer, undefined until Rust has looked. Looked for again whenever
 * something that asks comes on screen: one may have been installed. */
export function useBrowserProgram(): BrowserProgram | null | undefined {
  const chosen = usePreference("browserProgram");
  return useQuery({
    queryKey: qk.browserProgram(chosen),
    queryFn: api.browserProgram,
    staleTime: 0,
  }).data;
}
