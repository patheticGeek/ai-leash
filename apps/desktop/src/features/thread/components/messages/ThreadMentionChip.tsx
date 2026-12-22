import { Token } from "@astryxdesign/core/Token";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import * as stylex from "@stylexjs/stylex";
import { Bot, MessageSquare, MessageSquareOff } from "lucide-react";
import { threadSourceText, useThreadSource } from "../../hooks/useThreadSource";
import { showThread } from "../../showThread";

const styles = stylex.create({
  // A long title truncates (Token cuts its label with an ellipsis) rather
  // than running past the bubble.
  chip: { maxWidth: "100%" },
  // Sits in a line of message text, centred on it rather than on its
  // baseline, like a file mention's chip.
  inline: { verticalAlign: "middle" },
});

// A mentioned thread (`@thread:<handle>` in a sent message, `InlineThreadMention`):
// a small chip with its name, "Task 12 · title", "Project thread" or its
// title, and its project when that isn't this thread's; clicking it opens
// the thread (`showThread`). A sub-agent's chip has its description and the
// sub-agent tab's icon, and opens its transcript tab in the thread that
// spawned it, which its tooltip names. A deleted thread is a muted, disabled
// "deleted thread" chip. The one chip for a thread: an agent's `@thread:<handle>`
// in its reply is drawn with it too (`ThreadMentionTokenChip`), as Markdown thread
// links (Task 147) should be.
export default function ThreadMentionChip({
  id,
  isInline = false,
}: {
  /** The thread's full thread id. */
  id: string;
  isInline?: boolean;
}) {
  const source = useThreadSource(id);
  const text = threadSourceText(source);
  const isGone = source.status === "deleted";
  // Until the thread list has loaded (just at startup), a plain chip.
  const canOpen = source.status === "found";
  const isSubAgent = source.subAgentOf !== undefined;
  const tooltip = isGone
    ? "This thread was deleted"
    : isSubAgent
      ? `Sub-agent of ${source.subAgentOf}: ${text}`
      : text;
  return (
    <Tooltip content={tooltip} delay={400}>
      <Token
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
        onClick={canOpen ? () => void showThread(id) : undefined}
        xstyle={[styles.chip, isInline && styles.inline]}
      />
    </Tooltip>
  );
}
