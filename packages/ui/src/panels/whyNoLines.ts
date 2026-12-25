import type { GitDiffFile } from "@ai-leash/core/types";

/** Why an open file shows no lines. Null: it does. */
export function whyNoLines({
  isBinary,
  isTooLarge,
  hunks,
}: GitDiffFile): string | null {
  if (isBinary) return "Binary file, not shown.";
  if (isTooLarge) return "Too large to show here.";
  return hunks.length === 0 ? "No line changes (mode only)." : null;
}
