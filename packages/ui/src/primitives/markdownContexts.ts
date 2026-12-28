import type {
  InlineMention,
  InlineTabMention,
  InlineThreadMention,
  ThreadMentionToken,
} from "@ai-leash/core/text";
import { createContext, type ReactNode } from "react";

// What the views in rendered Markdown get from the surface around them:
// per-surface data and behaviour, which differs between places in one app
// (which thread a badge resolves against, a file Preview's folder). What the
// platform does (opening a link, the clipboard) is the host's
// (`../host/uiHost.ts`), not here.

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

// The folder a link's relative path resolves against: a Markdown file's own
// folder when its Preview is showing (`FileEditorTab`), else none — the
// thread's checkout, which the host's `openLink` knows. Scoped, not a host
// port: it differs from one surface to the next.
export const LinkBaseContext = createContext<string | null>(null);

// How an inline `@thread:<handle>` mention (`splitInlineMentions`'s
// `InlineThreadMention`) is drawn — a chip that opens the thread, supplied by the
// transcript (`Markdown` doesn't know about threads). Only used when
// `Markdown` is given `threads`.
export const ThreadMentionBadgeContext = createContext<
  ((ref: InlineThreadMention) => ReactNode) | null
>(null);

// How an inline `@terminal:<handle>` or `@browser:<handle>` mention
// (`splitInlineMentions`'s `InlineTabMention`) is drawn — a chip, supplied by the
// transcript. Only used when `Markdown` is given `tabs`.
export const TabMentionBadgeContext = createContext<
  ((mention: InlineTabMention) => ReactNode) | null
>(null);

// How an `@thread:<handle>` token in an agent's text (`remarkThreadMentionTokens`) is
// drawn: a chip for a thread the transcript can resolve the handle to, else
// `fallback`, the token as written (text, or inline code). Supplied by the
// transcript for agent-written text; with no provider (a user's own
// message, a file's Preview), tokens aren't looked for at all.
export const ThreadMentionTokenContext = createContext<
  ((link: ThreadMentionToken, fallback: ReactNode) => ReactNode) | null
>(null);
