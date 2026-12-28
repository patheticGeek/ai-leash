import { useContext } from "react";
import MentionPill from "../primitives/MentionPill";
import {
  type ThreadSource,
  ThreadSurfaceContext,
  threadSourceText,
} from "./threadSurface";

// A thread named in a message (`@thread:<handle>`): a small chip with its
// name, "Task 12 · title", "Project thread" or its title, and its project when
// that isn't this thread's; clicking it opens the thread. A sub-agent's chip
// has its description and the sub-agent tab's icon, and its tooltip names
// the thread that spawned it. A deleted thread is a muted, dashed
// "deleted thread" chip. The one chip for a thread: `ThreadMentionById` for an
// id a sent message mentions, `ThreadMentionTokenChip` for an agent's
// `@thread:<handle>`.
export default function ThreadMentionChip({
  source,
  onOpen,
  isInline = false,
}: {
  source: ThreadSource;
  /** Opens the thread; without it the chip only names it. */
  onOpen?: () => void;
  isInline?: boolean;
}) {
  const text = threadSourceText(source);
  const isGone = source.status === "deleted";
  // Until the thread list has loaded (just at startup), a plain chip.
  const canOpen = source.status === "found" && onOpen !== undefined;
  const isSubAgent = source.subAgentOf !== undefined;
  const tooltip = isGone
    ? "This thread was deleted"
    : isSubAgent
      ? `Sub-agent of ${source.subAgentOf} · ${text}`
      : `Thread · ${text}`;
  return (
    <MentionPill
      kind={isSubAgent ? "subAgent" : "thread"}
      label={text}
      tooltip={tooltip}
      isGone={isGone}
      isInline={isInline}
      description={canOpen ? `Open ${text}` : undefined}
      onClick={canOpen ? onOpen : undefined}
    />
  );
}

// The chip of a thread mentioned by its full id, looked up through the
// transcript's surface (`ThreadSurface.ResolveThread`).
export function ThreadMentionById({
  id,
  isInline = false,
}: {
  id: string;
  isInline?: boolean;
}) {
  const { ResolveThread, onOpenThread } = useContext(ThreadSurfaceContext);
  return (
    <ResolveThread target={{ kind: "id", id }}>
      {(thread) =>
        thread && (
          <ThreadMentionChip
            source={thread.source}
            onOpen={onOpenThread && (() => onOpenThread(thread.id))}
            isInline={isInline}
          />
        )
      }
    </ResolveThread>
  );
}
