import { Button } from "@astryxdesign/core/Button";
import { ChatComposerDrawer } from "@astryxdesign/core/Chat";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import {
  CircleAlert,
  ListOrdered,
  Paperclip,
  SendHorizontal,
} from "lucide-react";
import type { QueuedMessage } from "../../../../lib/tauriApi";

// A queued message's token shows its first line, cut to this many
// characters. The drawer's content row doesn't bound a token's width, so
// Token's own ellipsis never kicks in, and a long message would stretch the
// drawer past the composer and cover what's around it. The whole message is
// in the token's tooltip.
const MAX_LABEL_CHARS = 80;

// The text's first line, else (a message that's only attachments) their
// names.
function labelOf({
  text,
  attachments,
}: Pick<QueuedMessage, "text" | "attachments">): string {
  return text.trim()
    ? shortLabel(text)
    : shortLabel(attachments.map((a) => a.name).join(", "));
}

function shortLabel(text: string): string {
  const firstLine = text.trim().split("\n", 1)[0] ?? "";
  const isCut =
    firstLine.length > MAX_LABEL_CHARS || firstLine.length < text.trim().length;
  const shown = firstLine.slice(0, MAX_LABEL_CHARS).trimEnd();
  return isCut ? `${shown}…` : shown;
}

// The composer's drawer: one `Token` per message waiting in the
// conversation's queue (`chat/queue.rs`), which the backend sends one per
// turn — first token goes out next. Each has Send now (a ghost icon tool,
// like the other row tools) and × to remove it. One whose send failed went
// back to the head: its icon turns to an alert and its tooltip says why.
// Like Astryx's own drawer (and the Attachments and Review comments ones
// beside it) it starts open and collapses to an "N Queued messages" summary
// through its `count`; it unmounts once the queue is empty, so the next
// queue starts open again. The drawer's content row already lays the
// tokens out (wrapping, with a gap).
export default function QueuedDrawer({
  messages,
  onCancel,
  onSendNow,
}: {
  messages: QueuedMessage[];
  onCancel: (id: number) => void;
  onSendNow: (id: number) => void;
}) {
  return (
    <ChatComposerDrawer
      label="Queued messages"
      count={messages.length}
      aria-label="Queued messages"
    >
      {messages.map((message) => (
        <Tooltip
          key={message.id}
          content={
            <Text maxLines={8}>
              {message.error && `Not sent: ${message.error}\n\n`}
              {message.text}
              {message.attachments.length > 0 &&
                `${message.text ? "\n" : ""}+ ${message.attachments.length} attached`}
            </Text>
          }
          delay={600}
        >
          <Token
            label={labelOf(message)}
            icon={
              message.error ? (
                <CircleAlert size={14} />
              ) : message.attachments.length > 0 ? (
                <Paperclip size={14} />
              ) : (
                <ListOrdered size={14} />
              )
            }
            endContent={
              <Button
                label="Send now"
                tooltip="Send now"
                variant="ghost"
                size="sm"
                isIconOnly
                icon={<SendHorizontal size={14} />}
                onClick={() => onSendNow(message.id)}
              />
            }
            onRemove={() => onCancel(message.id)}
          />
        </Tooltip>
      ))}
    </ChatComposerDrawer>
  );
}
