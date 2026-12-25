import type { QueueItem } from "@ai-leash/core/host";

/** What there is to show of a message on one line. */
export const queuedText = ({ text, attachments }: QueueItem) =>
  text.trim().replace(/\s+/g, " ") || attachments.map((a) => a.name).join(", ");
