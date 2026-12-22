import { createContext, type ReactNode } from "react";
import type { InlineMention, InlineThreadMention } from "@/lib/mentions";
import type { ThreadMentionToken } from "@/lib/threadMentionTokens";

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
// thread's checkout, which the opener knows.
export const LinkBaseContext = createContext<string | null>(null);

// What clicking a link does, given its `href` and the `LinkBaseContext`
// folder: true when it was handled in the app (a local file opened in the
// side panel or the preview), so the click's default is stopped. Supplied
// by the app (`useMarkdownLinkOpener`; `Markdown` doesn't know about files
// or tabs); with none, every link opens as an ordinary link.
export const LinkOpenerContext = createContext<
  ((href: string, base: string | null) => boolean) | null
>(null);

// How an inline `@thread:<handle>` mention (`splitInlineMentions`'s
// `InlineThreadMention`) is drawn — a chip that opens the thread, supplied by the
// transcript (`Markdown` doesn't know about threads). Only used when
// `Markdown` is given `threads`.
export const ThreadMentionBadgeContext = createContext<
  ((ref: InlineThreadMention) => ReactNode) | null
>(null);

// How an `@thread:<handle>` token in an agent's text (`remarkThreadMentionTokens`) is
// drawn: a chip for a thread the transcript can resolve the handle to, else
// `fallback`, the token as written (text, or inline code). Supplied by the
// transcript for agent-written text; with no provider (a user's own
// message, a file's Preview), tokens aren't looked for at all.
export const ThreadMentionTokenContext = createContext<
  ((link: ThreadMentionToken, fallback: ReactNode) => ReactNode) | null
>(null);
