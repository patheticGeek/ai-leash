import { HostCallError } from "@ai-leash/core/host";

/** Why it didn't work, or that nobody knows whether it did. */
export function explain(error: unknown): string {
  const why = error instanceof Error ? error.message : String(error);
  const isUncertain =
    error instanceof HostCallError && error.code === "no_answer";
  return isUncertain
    ? `${why} It may have been done all the same: look before you send it again.`
    : why;
}
