import { createContext, type ReactNode } from "react";
import type { InlineMention } from "@/lib/mentions";

// What the run button on a shell code block does with its command. Provided by
// whoever hosts the transcript (`Markdown` doesn't know about terminals); with
// no provider, shell blocks just don't get a run button.
export const RunCommandContext = createContext<
  ((command: string) => void) | null
>(null);

// How an inline `@path` mention (`splitInlineMentions`) is drawn — a
// badge, supplied by the transcript (`Markdown` doesn't know about files or
// tabs). Only used when `Markdown` is given `mentions`.
export const MentionBadgeContext = createContext<
  ((mention: InlineMention) => ReactNode) | null
>(null);
