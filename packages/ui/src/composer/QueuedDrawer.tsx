import type { QueuedMessage } from "@ai-leash/core/types";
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
  X,
} from "lucide-react";
import { ChipOption, type ChipRow, ChipRows } from "../primitives";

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
  attachments = [],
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
// thread's queue (`thread/queue.rs`), which the backend sends when the turn
// ends — from the first token on, what's for the same pick as one message. Each
// has Send now (a ghost icon tool, like the other row tools) and × to remove
// it. One whose send failed went back to the head: its icon turns to an alert and its tooltip says why.
// Like Astryx's own drawer (and the Attachments and Review comments ones
// beside it) it starts open and collapses to an "N Queued messages" summary
// through its `count`; it unmounts once the queue is empty, so the next
// queue starts open again. The messages are one list (`ChipRows`): Enter (or
// Shift+F10) opens a message's menu, Delete removes it.
export default function QueuedDrawer({
  messages,
  onCancel,
  onSendNow,
  onOpen,
  onFocusLost,
}: {
  messages: readonly QueuedMessage[];
  onCancel: (id: number) => void;
  onSendNow: (id: number) => void;
  // A click or Enter on a message, for more to do with it than its buttons: the
  // phone, which has no menu or tooltip on a chip. Else Enter opens its menu.
  onOpen?: (id: number) => void;
  // The last message went with focus on it.
  onFocusLost?: () => void;
}) {
  const attached = ({ attachments }: QueuedMessage) => attachments?.length ?? 0;
  const rows: ChipRow[] = messages.map((message) => ({
    id: String(message.id),
    label: labelOf(message),
    onActivate: onOpen && (() => onOpen(message.id)),
    actions: [
      {
        id: "send",
        label: "Send now",
        icon: SendHorizontal,
        onSelect: () => onSendNow(message.id),
      },
      {
        id: "remove",
        label: "Remove",
        icon: X,
        shortcut: "Delete",
        isSeparated: true,
        onSelect: () => onCancel(message.id),
      },
    ],
    render: (option) => (
      <Tooltip
        content={
          <Text maxLines={8}>
            {message.error && `Not sent: ${message.error}\n\n`}
            {message.text}
            {attached(message) > 0 &&
              `${message.text ? "\n" : ""}+ ${attached(message)} attached`}
          </Text>
        }
        delay={600}
      >
        <ChipOption
          {...option}
          onClick={
            onOpen &&
            ((e) => {
              // Not on the chip's own buttons.
              if ((e.target as Element).closest("button")) return;
              onOpen(message.id);
            })
          }
        >
          <Token
            label={labelOf(message)}
            icon={
              message.error ? (
                <CircleAlert size={14} />
              ) : attached(message) > 0 ? (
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
        </ChipOption>
      </Tooltip>
    ),
  }));
  return (
    <ChatComposerDrawer
      label="Queued messages"
      count={messages.length}
      aria-label="Queued messages"
    >
      <ChipRows
        label="Queued messages"
        menuLabel="Queued message options"
        rows={rows}
        onFocusLost={onFocusLost}
      />
    </ChatComposerDrawer>
  );
}
