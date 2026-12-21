import { Token } from "@astryxdesign/core/Token";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import * as stylex from "@stylexjs/stylex";
import { Bot, MessageSquare, MessageSquareOff } from "lucide-react";
import { chatSourceText, useChatSource } from "../../hooks/useChatSource";
import { openChat } from "../../openChat";

const styles = stylex.create({
  // A long title truncates (Token cuts its label with an ellipsis) rather
  // than running past the bubble.
  chip: { maxWidth: "100%" },
  // Sits in a line of message text, centred on it rather than on its
  // baseline, like a file mention's chip.
  inline: { verticalAlign: "middle" },
});

// A referenced chat (`@chat:<handle>` in a sent message, `InlineChatRef`):
// a small chip with its name, "Task 12 · title", "Project chat" or its
// title, and its project when that isn't this chat's; clicking it opens
// the chat (`openChat`). A sub-agent's chip has its description and the
// sub-agent tab's icon, and opens its transcript tab in the chat that
// spawned it, which its tooltip names. A deleted chat is a muted, disabled
// "deleted chat" chip. The one chip for a chat: an agent's `@chat:<handle>`
// in its reply is drawn with it too (`ChatLinkChip`), as Markdown chat
// links (Task 147) should be.
export default function ChatRefChip({
  id,
  isInline = false,
}: {
  /** The chat's full conversation id. */
  id: string;
  isInline?: boolean;
}) {
  const source = useChatSource(id);
  const text = chatSourceText(source);
  const isGone = source.status === "deleted";
  // Until the chat list has loaded (just at startup), a plain chip.
  const canOpen = source.status === "found";
  const isSubAgent = source.subAgentOf !== undefined;
  const tooltip = isGone
    ? "This chat was deleted"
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
        onClick={canOpen ? () => void openChat(id) : undefined}
        xstyle={[styles.chip, isInline && styles.inline]}
      />
    </Tooltip>
  );
}
