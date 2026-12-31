import {
  browserTabNamed,
  type TabMentionKind,
  terminalNamed,
} from "@ai-leash/core/text";
import type { ResolveTabMentionProps } from "@ai-leash/ui/thread";
import { useQuery } from "@tanstack/react-query";
import { foundTaskQuery } from "@/data/board";
import { useAppStore } from "@/store";
import { useMentionSources } from "../hooks/useMentionLookup";
import { openTabMention, openTaskMention } from "../openMention";

interface ResolveProps extends Pick<ResolveTabMentionProps, "children"> {
  handle: string;
}

// The transcript's lookup of a mentioned terminal, Browser tab or task
// (`ThreadSurface.ResolveTabMention`).
export default function ResolveTabMention({
  mention: { tab, handle },
  children,
}: ResolveTabMentionProps) {
  return tab === "task" ? (
    <ResolveTask handle={handle}>{children}</ResolveTask>
  ) : (
    <ResolveTab kind={tab} handle={handle}>
      {children}
    </ResolveTab>
  );
}

function ResolveTask({ handle, children }: ResolveProps) {
  const { data } = useQuery(foundTaskQuery(handle));
  return children({
    isGone: data !== undefined && !data.task,
    onOpen: data?.task
      ? () => void openTaskMention(handle).catch(console.error)
      : undefined,
  });
}

// Over the thread on screen's shells, Actions, background terminals and tabs, as
// its message box names them.
function ResolveTab({
  kind,
  handle,
  children,
}: ResolveProps & { kind: TabMentionKind }) {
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
