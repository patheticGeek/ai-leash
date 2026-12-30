import { browserTabNamed, terminalNamed } from "@ai-leash/core/text";
import type { ResolveTabMentionProps } from "@ai-leash/ui/thread";
import { useAppStore } from "@/store";
import { useMentionSources } from "../hooks/useMentionLookup";
import { openTabMention } from "../openMention";

// The transcript's lookup of a mentioned terminal or Browser tab
// (`ThreadSurface.ResolveTabMention`) over the thread on screen's: its shells,
// Actions, background terminals and tabs, as its message box names them.
export default function ResolveTabMention({
  mention: { tab: kind, handle },
  children,
}: ResolveTabMentionProps) {
  const threadId = useAppStore((s) => s.activeThreadId);
  const isTerminal = kind === "terminal";
  const sources = useMentionSources(threadId, {
    terminals: isTerminal,
    browsers: !isTerminal,
  });
  const { shells, background, actions } = sources;
  const data = { tabs: sources.tabs.all, shells, background, actions };
  const found = isTerminal
    ? terminalNamed(data, handle)
    : browserTabNamed(data.tabs, handle);
  return children({
    isGone: found === null,
    onOpen: found ? () => void openTabMention(kind, handle, data) : undefined,
  });
}
