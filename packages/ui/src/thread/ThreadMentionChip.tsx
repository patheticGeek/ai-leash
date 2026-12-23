import { Token } from "@astryxdesign/core/Token";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import * as stylex from "@stylexjs/stylex";
import { Bot, MessageSquare, MessageSquareOff } from "lucide-react";
import { useContext, useRef } from "react";
import {
  type ThreadSource,
  ThreadSurfaceContext,
  threadSourceText,
} from "./threadSurface";

const styles = stylex.create({
  // A long title truncates (Token cuts its label with an ellipsis) rather
  // than running past the bubble.
  chip: { maxWidth: "100%" },
  // Sits in a line of message text, centred on it rather than on its
  // baseline, like a file mention's chip.
  inline: { verticalAlign: "middle" },
});

// A thread named in a message (`@thread:<handle>`): a small chip with its
// name, "Task 12 · title", "Project thread" or its title, and its project when
// that isn't this thread's; clicking it opens the thread. A sub-agent's chip
// has its description and the sub-agent tab's icon, and its tooltip names
// the thread that spawned it. A deleted thread is a muted, disabled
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
  // Beside the chip, not around it: a chip sits in a paragraph, where the
  // tooltip's own wrapper (a div) can't be.
  const chipRef = useRef<HTMLElement>(null);
  const text = threadSourceText(source);
  const isGone = source.status === "deleted";
  // Until the thread list has loaded (just at startup), a plain chip.
  const canOpen = source.status === "found" && onOpen !== undefined;
  const isSubAgent = source.subAgentOf !== undefined;
  const tooltip = isGone
    ? "This thread was deleted"
    : isSubAgent
      ? `Sub-agent of ${source.subAgentOf}: ${text}`
      : text;
  return (
    <>
      <Token
        ref={chipRef}
        size="sm"
        label={text}
        icon={
          isGone ? (
            <MessageSquareOff size={12} />
          ) : isSubAgent ? (
            <Bot size={12} />
          ) : (
            <MessageSquare size={12} />
          )
        }
        description={canOpen ? `Open ${text}` : undefined}
        isDisabled={isGone}
        onClick={canOpen ? onOpen : undefined}
        xstyle={[styles.chip, isInline && styles.inline]}
      />
      <Tooltip anchorRef={chipRef} content={tooltip} delay={400} />
    </>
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
