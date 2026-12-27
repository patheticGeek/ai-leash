import type { QueuedMessage } from "@ai-leash/core/types";

/** What there is to show of a message on one line. */
export const queuedText = ({ text, attachments }: QueuedMessage) =>
  text.trim().replace(/\s+/g, " ") ||
  (attachments ?? []).map((a) => a.name).join(", ");
