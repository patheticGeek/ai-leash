import type { Attachment } from "@ai-leash/core/types";

// Set when the agent won't get the whole file.
export function attachmentWarning(a: Attachment): string | null {
  if (a.isRemote) return null;
  if (a.truncated) return "Over 1 MB: only the first 1 MB is attached.";
  if (a.kind === "binary" && !a.storedPath) {
    return "Too large to copy: only its path, type and size are attached.";
  }
  if (a.downscaled) return "Downscaled to fit the 5 MB image limit.";
  return null;
}
