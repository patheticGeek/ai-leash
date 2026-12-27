import type { Attachment } from "@ai-leash/core/types";

// Set when the agent won't get the whole file.
export function attachmentWarning(a: Attachment): string | null {
  if (a.isTruncated) return "Over 1 MB: only the first 1 MB is attached.";
  if (a.kind === "file" && !a.path) {
    return "Too large to copy: only its path, type and size are attached.";
  }
  if (a.isDownscaled) return "Downscaled to fit the 5 MB image limit.";
  return null;
}
